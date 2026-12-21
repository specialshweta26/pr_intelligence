import { refreshYoutubeFigures } from '@/lib/youtube-figures';
import { engineCovers } from '@/lib/youtube/jobs';
import { and, desc, eq, gte, sql, type SQL } from 'drizzle-orm';
import { getDb, getMeta, setMeta } from '@/lib/db';
import { mentions, projects } from '@/lib/db/schema';
import { ingestProject } from '@/lib/ingest';
import { enrichArticles } from '@/lib/article-enrich';
import { ingestReviews } from '@/lib/reviews';
import { ingestSport } from '@/lib/sport';
import { ingestSearchInterest } from '@/lib/search-interest';
import { ingestWikiEdits } from '@/lib/wikipedia';
import { ingestFactChecks } from '@/lib/factcheck';
import { ingestTrials } from '@/lib/trials';
import { hydrateConnectorCredentials } from '@/lib/connector-credentials';
import {
  analyzePendingMentions, clusterNewsStories, generateDailyBrief, scoreTopContent,
} from '@/lib/claude';
import { detectAlerts } from '@/lib/alerts';
import { computeTrends, explainTrends } from '@/lib/trends';
import { detectNarratives } from '@/lib/narratives';
import { notifyAlerts, notifyDailyDigest } from '@/lib/notify';
import { extractTimelineEvents } from '@/lib/timeline';
import { recordMentionMetrics } from '@/lib/metric-history';
import { syncAccountsDaily } from '@/lib/social-accounts';
import { refreshProjectAudience } from '@/lib/instagram-audience';
import { refreshProjectInsights } from '@/lib/instagram-insights';
import { refreshPointOfViewIfStale } from '@/lib/pov';
import { alerts as alertsTable, users as usersTable } from '@/lib/db/schema';
import { getTrends } from '@/lib/trends';
import { isOne8Project, loadProjectCoverage, one8CoverageSplit } from '@/lib/one8-coverage';
import { getBrandEvents } from '@/lib/data';
import { BRAND_BRIEF_EVENT_DAYS, ONE8_BRIEF_EVENT_DAYS, briefEvents, type BriefEvents } from '@/lib/event-brief';

/** L'AI è attiva per il proprietario del progetto? (admin/legacy sempre sì; membri solo se abilitati) */
async function ownerAiEnabled(db: Awaited<ReturnType<typeof getDb>>, ownerId: number | null): Promise<boolean> {
  if (ownerId == null) return true; // progetti legacy senza proprietario
  const [owner] = await db.select({ role: usersTable.role, ai: usersTable.aiEnabled })
    .from(usersTable).where(eq(usersTable.id, ownerId));
  return Boolean(owner && (owner.role === 'admin' || owner.ai === 1));
}

/** When a brand last finished a full refresh, from the button or on schedule. */
export const fullRefreshKey = (projectId: number) => `full_refresh_p${projectId}`;

const LOCK_TTL_MS = 5 * 60_000;
/** Lock separato per progetto: aggiornare un progetto non deve bloccare gli altri.
 *  (Il cron, che li fa tutti, usa la chiave globale storica.) */
const lockKey = (projectId?: number) => (projectId ? `pipeline_lock_p${projectId}` : 'pipeline_lock');

/** Whether a refresh of this brand, or of all brands, is in progress. */
export async function pipelineRunning(projectId: number) {
  const locks = await Promise.all([getMeta<string>(lockKey(projectId)), getMeta<string>(lockKey())]);
  return locks.some((lock) => lock && Date.now() - new Date(lock).getTime() < LOCK_TTL_MS);
}

/**
 * Pipeline completa: ingestion → analisi Claude → alert.
 * - full=true: aggiunge storie, content ratings, narrazioni, timeline e daily brief
 *   (usato sia dal cron sia dal "Refresh now" manuale, così l'aggiornamento è completo).
 * - digest=true: invia il digest Telegram del mattino (solo cron; il refresh manuale NON
 *   deve spammare notifiche a ogni click).
 * - projectId: aggiorna SOLO quel progetto. Il pulsante "Refresh now" lo passa
 *   sempre. Senza, si aggiornano tutti i progetti in sequenza: giusto per il
 *   cron notturno, sbagliato per un click — su un'istanza con più progetti (e
 *   con le ricerche per concorrente del Benchmark) la somma dei tempi supera
 *   il limite di durata della funzione serverless, che viene uccisa a metà.
 *   Il risultato era il peggiore possibile: nessun errore visibile, il
 *   progetto che stavi guardando non veniva mai raggiunto, e il lock restava
 *   appeso (il `finally` non gira su un processo ucciso) facendo rispondere
 *   "aggiornamento già in corso" ai tentativi successivi.
 */
/** Hold a brand's refresh lock while `work` runs, renewing it, so the request path and the hashtag check keep off the brand. */
export async function withBrandLock<T>(projectId: number, work: () => Promise<T>) {
  if (await pipelineRunning(projectId)) throw new Error('Another refresh of this brand is running.');
  const key = lockKey(projectId);
  await setMeta(key, new Date().toISOString());
  const renew = setInterval(() => { setMeta(key, new Date().toISOString()).catch(() => {}); }, LOCK_TTL_MS / 3);
  try {
    return await work();
  } finally {
    clearInterval(renew);
    await setMeta(key, null);
  }
}

export { hydrateConnectorCredentials };

export async function runPipeline(opts: { full?: boolean; digest?: boolean; projectId?: number } = {}) {
  const db = await getDb();

  const key = lockKey(opts.projectId);
  const lock = await getMeta<string>(key);
  if (lock && Date.now() - new Date(lock).getTime() < LOCK_TTL_MS) {
    return { skipped: true, reason: 'pipeline already running' };
  }
  await setMeta(key, new Date().toISOString());

  try {
    // Va fatto qui, non solo dentro ingestProject: i progetti "upload" saltano
    // ingestProject, e senza questo le credenziali (football-data, Google
    // Places, ecc.) resterebbero invisibili a cfg() per l'intera esecuzione.
    await hydrateConnectorCredentials();
    const allProjects = opts.projectId
      ? await db.select().from(projects).where(eq(projects.id, opts.projectId))
      : await db.select().from(projects);
    const summary: Record<string, unknown>[] = [];

    for (const project of allProjects) {
      const ingest = await collectProject(project);
      // Collection is done and saved. The AI work runs on its own: if the AI provider fails, what was collected stays,
      // and the articles still waiting are analysed on the next run.
      let row: Record<string, unknown>;
      try {
        row = await analyseProject(project, opts, ingest.inserted);
        await setMeta(analysisStatusKey(project.id), { ok: true, at: new Date().toISOString() });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`[pipeline] analysis failed for "${project.name}", collection kept:`, message);
        await setMeta(analysisStatusKey(project.id), { ok: false, at: new Date().toISOString(), error: message.slice(0, 300) });
        row = { project: project.name, inserted: ingest.inserted, analysisError: message.slice(0, 300) };
      }
      summary.push(row);
      if (opts.full) await setMeta(fullRefreshKey(project.id), new Date().toISOString());
    }

    await pruneOldMentions();

    return { skipped: false, summary };
  } finally {
    await setMeta(key, null);
  }
}


/** The collection part of a refresh: every source, articles' text, reviews, sport, accounts and Instagram. Saves as it goes. */
export async function collectProject(project: typeof projects.$inferSelect) {
  // I progetti "upload" non fanno scraping: le mention arrivano dai file
  // caricati dall'utente. La pipeline salta l'ingestion ma esegue comunque
  // l'analisi AI sulle mention ancora da taggare.
  const ingest = project.mode === 'upload'
    ? { inserted: 0 }
    : await (async () => {
        console.log(`[pipeline] ingestion per "${project.name}"…`);
        const r = await ingestProject(project);
        console.log(`[pipeline] ingestion completata: ${r.inserted} nuove mention`);
        return r;
      })();
  // Searches read only new videos, so the counters of recent ones are refreshed on their own.
  if (project.mode !== 'upload' && !await engineCovers(project.id)) {
    const youtube = await refreshYoutubeFigures(project.id).catch((e) => {
      console.error(`[pipeline] YouTube figures failed for "${project.name}":`, e instanceof Error ? e.message : e);
      return { videos: 0, updated: 0 };
    });
    if (youtube.updated) console.log(`[pipeline] YouTube: figures of ${youtube.updated} recent videos refreshed`);
  }
  // Testo degli articoli PRIMA dell'analisi: se il pezzo è disponibile,
  // sentiment e temi si giudicano sul contenuto vero e non sul titolo.
  // Non costa nulla in AI — sono solo pagine web.
  const articles = project.mode === 'upload'
    ? { tried: 0, extracted: 0 }
    : await enrichArticles(project.id);
  if (articles.tried) {
    console.log(`[pipeline] articoli: ${articles.extracted}/${articles.tried} testi estratti`);
  }

  // Recensioni: sezione autonoma, indipendente dalla modalità del progetto
  // (anche un progetto "upload" può seguire un'app o un locale) e senza
  // costo AI — il voto è già il sentimento.
  const revs = await ingestReviews(project.id).catch((e) => {
    console.error(`[pipeline] recensioni fallite per "${project.name}":`, e);
    return { tried: 0, fetched: 0 };
  });
  if (revs.tried) console.log(`[pipeline] recensioni: ${revs.fetched} lette da ${revs.tried} fonti`);

  // Sport: altra sezione autonoma, stesso principio — risultati e prezzo
  // di borsa sono fatti con una data fissa, non menzioni da interpretare.
  const sport = await ingestSport(project.id).catch((e) => {
    console.error(`[pipeline] sport fallito per "${project.name}":`, e);
    return { tried: 0, matches: 0, prices: 0 };
  });
  if (sport.tried) console.log(`[pipeline] sport: ${sport.matches} partite, ${sport.prices} quotazioni`);

  // Interesse di ricerca: arricchisce il Benchmark, non è mai critico —
  // un endpoint non documentato che fallisce non deve fermare il resto.
  const interest = await ingestSearchInterest(project.id).catch((e) => {
    console.error(`[pipeline] interesse di ricerca fallito per "${project.name}":`, e);
    return { tried: 0, points: 0 };
  });
  if (interest.tried) console.log(`[pipeline] interesse di ricerca: ${interest.points} punti`);

  // Daily readings: without them Agilitas Brand Intelligence only knows today's counters, never how they moved.
  await recordMentionMetrics(project.id).catch((e) => console.error(`[pipeline] metric history failed for "${project.name}":`, e));
  const accounts = await syncAccountsDaily(project).catch((e) => {
    console.error(`[pipeline] account refresh failed for "${project.name}":`, e);
    return { refreshed: 0, failed: 0 };
  });
  if (accounts.refreshed || accounts.failed) console.log(`[pipeline] accounts: ${accounts.refreshed} refreshed, ${accounts.failed} failed`);

  // Comments and replies on the brand's own Instagram posts: every refresh, unlike the daily counters above.
  const audience = await refreshProjectAudience(project).catch((e) => {
    console.error(`[pipeline] Instagram conversations failed for "${project.name}":`, e);
    return { items: 0, refreshed: 0, failed: 0 };
  });
  if (audience.refreshed || audience.failed) console.log(`[pipeline] Instagram conversations: ${audience.items} read, ${audience.failed} accounts failed`);

  // Account figures per day, and stories before Meta removes them.
  const insights = await refreshProjectInsights(project).catch((e) => {
    console.error(`[pipeline] Instagram insights failed for "${project.name}":`, e);
    return { handles: 0, days: 0, stories: 0, failed: 0 };
  });
  if (insights.handles || insights.failed) console.log(`[pipeline] Instagram insights: ${insights.days} days, ${insights.stories} stories, ${insights.failed} accounts failed`);

  // Wikipedia: nessuna chiave, nessun costo — controllato ad ogni ciclo.
  const wiki = await ingestWikiEdits(project.id).catch((e) => {
    console.error(`[pipeline] wikipedia fallito per "${project.name}":`, e);
    return { tried: 0, edits: 0 };
  });
  if (wiki.tried) console.log(`[pipeline] wikipedia: ${wiki.edits} revisioni`);

  // Verifiche e studi clinici: fatti con una data e una fonte, senza costo
  // AI. Vanno DOPO l'ingestion, perché misurano quanto le affermazioni e
  // i trattamenti circolano nelle menzioni appena raccolte.
  const facts = await ingestFactChecks(project.id).catch((e) => {
    console.error(`[pipeline] verifiche fallite per "${project.name}":`, e);
    return { tried: 0, claims: 0 };
  });
  if (facts.tried) console.log(`[pipeline] verifiche: ${facts.claims} affermazioni`);
  const trials = await ingestTrials(project.id).catch((e) => {
    console.error(`[pipeline] studi clinici falliti per "${project.name}":`, e);
    return { tried: 0, trials: 0 };
  });
  if (trials.tried) console.log(`[pipeline] studi clinici: ${trials.trials}`);
  return ingest;
}

/** Mentions the app collected are kept 90 days. */
export async function pruneOldMentions() {
  const db = await getDb();
  // Retention: 90 giorni (free tier Neon) — MA SOLO SU CIÒ CHE AGILITAS RACCOGLIE.
  //
  // Quello che arriva da un file caricato non è uno stream che si rinnova: è
  // l'archivio di chi lo ha caricato, e spesso è per definizione vecchio —
  // un Excel di post 2023-2025 è più vecchio di novanta giorni in ogni sua
  // riga. Con la regola applicata a tutti, ogni raccolta cancellava
  // silenziosamente l'intero import: si importava, si vedevano le righe, e
  // poco dopo l'archivio era vuoto senza che niente lo dicesse.
  //
  // Ricaricare il file non serviva a niente, perché il giro dopo spariva di
  // nuovo. È il motivo per cui un progetto importato sembrava non contenere
  // né contenuti né persone.
  await db.execute(sql`
    DELETE FROM mentions
    WHERE published_at < now() - interval '90 days'
      AND import_file_id IS NULL`);
}

export const analysisStatusKey = (projectId: number) => `analysis_status_p${projectId}`;

/** The AI part of a refresh: sentiment and themes of new mentions, alerts, trends and, on a full refresh, stories and the brief. */
export async function analyseProject(project: typeof projects.$inferSelect, opts: { full?: boolean; digest?: boolean }, inserted: number) {
  const db = await getDb();
  // Se il proprietario è "dormiente" (membro senza AI), si raccolgono i dati
  // ma si saltano tutte le analisi Claude (nessun costo API).
  const aiOn = await ownerAiEnabled(db, project.ownerId);
  const theme = [project.name, project.semanticContext, `termini: ${project.keywords.join(', ')}`]
    .filter(Boolean).join(' — ');
  const analysis = aiOn
    ? await analyzePendingMentions(project.id, theme)
    : { analyzed: 0, pending: 0 };
  console.log(`[pipeline] analisi: ${analysis.analyzed} analizzate, ${analysis.pending} in attesa${aiOn ? '' : ' (AI dormiente)'}`);
  const newAlerts = await detectAlerts(project.id, { aiContext: aiOn });
  const trendCount = await computeTrends(project.id);
  const row: Record<string, unknown> = {
    project: project.name, aiOn, inserted,
    analyzed: analysis.analyzed, alerts: newAlerts, trends: trendCount,
  };

  // Notifica push solo per gli alert appena creati (mai più di un messaggio a giro)
  if (newAlerts > 0) {
    const fresh = await db.select({
      message: alertsTable.message, severity: alertsTable.severity, data: alertsTable.data,
    })
      .from(alertsTable)
      .where(eq(alertsTable.projectId, project.id))
      .orderBy(desc(alertsTable.createdAt))
      .limit(newAlerts);
    await notifyAlerts(project.name, fresh.map((f) => ({
      severity: f.severity,
      // La spiegazione AI viaggia anche nella notifica push
      message: (f.data as { explanation?: string } | null)?.explanation
        ? `${f.message}\n${(f.data as { explanation?: string }).explanation}`
        : f.message,
    })));
  }

  if (opts.full && aiOn) {
    row.timeline = await extractTimelineEvents(project.id);
    row.trendsExplained = await explainTrends(project.id);
    row.narratives = await detectNarratives(project.id);
    row.stories = await clusterNewsStories(project.id);
    row.rated = await scoreTopContent(project.id, project.name);
    const briefData = await collectBriefData(project.id, isOne8Project(project));
    row.brief = await generateDailyBrief(project.id, project.name, briefData);
    // Point of View: vista a 90 giorni, quindi si rinfresca al massimo una
    // volta a settimana. Senza questo esisterebbe solo se qualcuno clicca.
    row.pov = await refreshPointOfViewIfStale(project.id);

    // Digest silenzioso del mattino: una riga di numeri + link al brief.
    // Solo dal cron (opts.digest): il refresh manuale non deve notificare a ogni click.
    if (row.brief && opts.digest) {
      const h24 = new Date(Date.now() - 24 * 3600_000);
      const [agg] = await db.select({
        n: sql<number>`count(*)`,
        avg: sql<number | null>`avg(${mentions.sentimentScore})`,
      }).from(mentions)
        .where(and(eq(mentions.projectId, project.id), gte(mentions.publishedAt, h24)));
      const avg = agg.avg === null ? null : Number(agg.avg);
      const topTrend = (await getTrends(project.id))[0]?.topic;
      await notifyDailyDigest(project.name, {
        mentions24h: Number(agg.n),
        sentiment: avg === null ? 'analyzing' : avg > 0.15 ? 'positive' : avg < -0.15 ? 'negative' : 'neutral',
        topTrend,
      });
    }
  }
  return row;
}

/** Dati aggregati delle ultime 24h da passare a Claude per il daily brief. */
/** Dati delle ultime 24h per il brief. Esportata: la usa anche la generazione
 *  su richiesta quando il ciclo notturno non ha prodotto il brief di oggi. */
export type BriefData = {
  /** Finestra effettivamente usata, da dichiarare nel brief. */
  window: '24 hours' | '7 days' | '30 days' | '90 days';
  /** Mention nella finestra. Se 0, non c'è niente da raccontare. */
  total: number;
  coverageUpdatedAt: string | null;
  volumePerFonte: { source: string; n: number }[];
  sentiment: { sentiment: string | null; n: number }[];
  temiPrincipali: Record<string, unknown>[];
  contenutiTop: { fonte: string; dove: string | null; sentiment: string | null; testo: string; publishedAt?: string }[];
  one8ArticleLead?: { kohli: number; brand: number; unclear: number };
  eventGroups?: BriefEvents;
  eventDays?: number;
};

/** Scaletta di finestre: si allarga solo se la precedente è troppo magra. */
const BRIEF_WINDOWS: { label: BriefData['window']; hours: number }[] = [
  { label: '24 hours', hours: 24 },
  { label: '7 days', hours: 24 * 7 },
  { label: '30 days', hours: 24 * 30 },
];
/** Sotto questa soglia una giornata non regge un brief: si allarga la finestra. */
const THIN_DAY = 5;

async function briefWindow(scope: SQL, since: Date, one8Only: boolean) {
  const db = await getDb();
  const where = and(scope, gte(mentions.publishedAt, since),
    one8Only ? eq(mentions.kind, 'article') : undefined);

  const bySource = await db.select({
    source: mentions.source, n: sql<number>`count(*)`,
  }).from(mentions).where(where).groupBy(mentions.source);

  const total = bySource.reduce((s, r) => s + Number(r.n), 0);
  if (total === 0) return { total, bySource, bySentiment: [], topics: [], top: [] };

  const bySentiment = await db.select({
    sentiment: mentions.sentiment, n: sql<number>`count(*)`,
  }).from(mentions).where(where).groupBy(mentions.sentiment);

  const topTopics = await db.execute(sql`
    SELECT t AS topic, count(*) AS n
    FROM mentions, jsonb_array_elements_text(topics) AS t
    WHERE ${where}
    GROUP BY t ORDER BY n DESC LIMIT 10
  `);

  const top = await db.select({
    source: mentions.source, title: mentions.title, content: mentions.content,
    sentiment: mentions.sentiment, engagementScore: mentions.engagementScore,
    community: mentions.community, publishedAt: mentions.publishedAt,
  }).from(mentions).where(where).orderBy(...(one8Only
    ? [desc(mentions.publishedAt), desc(mentions.id)] : [desc(mentions.engagementScore)])).limit(15);

  return { total, bySource, bySentiment, topics: topTopics.rows, top };
}

/**
 * Dati per il brief. La finestra si allarga da sola quando le 24 ore sono magre.
 *
 * Perché: su un tema B2B di nicchia il volume giornaliero è legittimamente
 * vicino a zero, e le fonti gratuite ordinano per pertinenza, non per data —
 * quindi in 24 ore spesso non cade nulla anche quando la settimana è ricca.
 * Con la sola finestra a 24 ore il brief usciva "vuoto" pur essendoci centinaia
 * di articoli. Meglio un brief settimanale dichiarato che uno quotidiano finto.
 */
export async function collectBriefData(projectId: number, one8Only = false): Promise<BriefData> {
  const coverage = await loadProjectCoverage(projectId);
  const now = Date.now();
  const windows = one8Only ? [...BRIEF_WINDOWS, { label: '90 days' as const, hours: 24 * 90 }] : BRIEF_WINDOWS;
  let picked = windows[0];
  let since = new Date(now - picked.hours * 3600_000);
  let data = await briefWindow(coverage.where, since, one8Only);

  // Si prende la PRIMA finestra abbastanza ricca; se nessuna lo è, la più ricca
  // fra quelle provate. Attenzione: non ci si può fermare al primo passo che
  // non aggiunge nulla — una settimana vuota non implica un mese vuoto, ed è
  // proprio il caso dei progetti alimentati a ondate (o da file caricati).
  for (const w of windows.slice(1)) {
    if (data.total >= THIN_DAY) break;
    const widerSince = new Date(now - w.hours * 3600_000);
    const wider = await briefWindow(coverage.where, widerSince, one8Only);
    if (wider.total > data.total) {
      picked = w;
      since = widerSince;
      data = wider;
    }
  }

  const eventDays = one8Only ? ONE8_BRIEF_EVENT_DAYS : BRAND_BRIEF_EVENT_DAYS;
  const [one8ArticleLead, eventGroups] = await Promise.all([
    one8Only ? one8CoverageSplit(projectId, since) : undefined,
    getBrandEvents(projectId, { days: eventDays }).then((events) =>
      briefEvents(one8Only ? events : events.slice(0, 12))),
  ]);
  return {
    window: picked.label,
    total: data.total,
    coverageUpdatedAt: coverage.updatedAt,
    one8ArticleLead,
    eventGroups,
    eventDays,
    volumePerFonte: data.bySource.map((r) => ({ source: r.source, n: Number(r.n) })),
    sentiment: data.bySentiment.map((r) => ({ sentiment: r.sentiment, n: Number(r.n) })),
    temiPrincipali: data.topics as Record<string, unknown>[],
    contenutiTop: data.top.map((m) => ({
      fonte: m.source, dove: m.community, sentiment: m.sentiment,
      testo: `${m.title ?? ''} ${m.content}`.slice(0, 250).trim(),
      ...(one8Only ? { publishedAt: m.publishedAt.toISOString().slice(0, 10) } : {}),
    })),
  };
}
