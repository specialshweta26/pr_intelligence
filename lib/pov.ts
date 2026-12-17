import { getAgilitasScope } from '@/lib/agilitas-scope-server';
import { agilitasDayCount } from '@/lib/agilitas-scope';
import { sql } from 'drizzle-orm';
import { getDb, getMeta, setMeta } from '@/lib/db';
import { callClaude, claudeAvailable, MODELS } from '@/lib/claude';
import { coverageCacheSuffix, getCoverageProject, loadProjectCoverage, projectCoverage } from '@/lib/one8-coverage';
import { getNarratives } from '@/lib/narratives';
import { getContentLocale, type ContentLocale } from '@/lib/content-locale';

// ---------------------------------------------------------------------------
// Point of View — la tesi argomentata sul mercato, con i numeri sotto.
//
// Principio: l'AI NON calcola e NON inventa numeri. Il "fact pack" è prodotto da
// SQL puro; l'AI riceve solo cifre già verificate + un elenco chiuso di post
// citabili, e si limita ad argomentare. Ogni citazione viene poi validata dal
// codice contro quell'elenco: le citazioni inventate vengono scartate.
// Se l'AI non è disponibile, il fact pack resta comunque visibile e utile.
// ---------------------------------------------------------------------------

const TZ = 'Europe/Rome';

export type TopicShift = {
  topic: string; nNow: number; nPrev: number; changePct: number | null;
  sNow: number | null; sPrev: number | null;
  status: 'emerging' | 'rising' | 'stable' | 'declining';
};
export type Citation = {
  id: number; title: string; source: string; date: string;
  sentiment: string | null; url: string | null; engagement: number;
};
export type FactPack = {
  days: number;
  /** Length of the recent window and of the one before it. */
  compareDays: number;
  /** Set when Agilitas Brand Intelligence began collecting after the earlier window opened. Growth would then measure Agilitas Brand Intelligence, not the market. */
  collectingSince: string | null;
  total: number;
  totalNow: number;
  totalPrev: number;
  volumeChangePct: number | null;
  sentNow: number | null;
  sentPrev: number | null;
  weekly: { week: string; n: number; s: number | null }[];
  topics: TopicShift[];
  sources: { source: string; n: number; s: number | null }[];
  peaks: { day: string; n: number; topic: string | null }[];
  citations: Citation[];
  narratives: { title: string; stance: string | null; coordinated: boolean; posts: number }[];
};

/** Un numero da mettere in evidenza sulla slide: valore grande + didascalia. */
export type PovStat = { value: string; label: string };

/** Blocco pronto per una slide: titolo, testo esplicativo, numeri a sostegno. */
export type PovBlock = {
  title: string;
  kind: 'trend' | 'innovation' | 'concept' | 'risk' | 'opportunity';
  body: string;
  stats: PovStat[];
  confidence: 'high' | 'medium' | 'low';
  citations: number[];
};
/** Paragrafo di apertura: introduce la tesi citando i post reali. */
export type PovIntro = { text: string; citations: number[] };

export type PointOfView = {
  headline: string;
  /** 2-3 paragrafi che introducono il punto di vista prima dei blocchi. */
  intro: PovIntro[];
  blocks: PovBlock[];
  counterSignals: { point: string; citations: number[] }[];
  implications: string[];
  watch: string[];
  generatedAt: string;
  /** Lingua in cui questo testo è stato scritto (o tradotto). */
  locale?: ContentLocale;
};

/** Tutti i numeri del Point of View: SQL puro, nessuna AI. */
export async function povFactPack(projectId: number, days = 90, coverage?: ReturnType<typeof projectCoverage>): Promise<FactPack> {
  const db = await getDb();
  const filters = await getAgilitasScope();
  const { where: scope } = filters ? await loadProjectCoverage(projectId, 'comparison')
    : coverage ?? await loadProjectCoverage(projectId);
  if (filters) days = agilitasDayCount(filters);
  const half = Math.round(days / 3);
  const nowSince = filters?.from ?? new Date(Date.now() - half * 86400_000).toISOString();
  const prevSince = filters?.previousFrom ?? new Date(Date.now() - half * 2 * 86400_000).toISOString();
  const winSince = filters?.from ?? new Date(Date.now() - days * 86400_000).toISOString();

  const [totals] = (await db.execute(sql`
    SELECT
      count(*) FILTER (WHERE published_at >= ${winSince}::timestamptz) AS total,
      count(*) FILTER (WHERE published_at >= ${nowSince}::timestamptz) AS n_now,
      count(*) FILTER (WHERE published_at >= ${prevSince}::timestamptz
                         AND published_at < ${nowSince}::timestamptz) AS n_prev,
      avg(sentiment_score) FILTER (WHERE published_at >= ${nowSince}::timestamptz) AS s_now,
      avg(sentiment_score) FILTER (WHERE published_at >= ${prevSince}::timestamptz
                                     AND published_at < ${nowSince}::timestamptz) AS s_prev
    FROM mentions WHERE ${scope}
  `)).rows as { total: number; n_now: number; n_prev: number; s_now: number | null; s_prev: number | null }[];

  const [first] = (await db.execute(sql`SELECT to_char(min(fetched_at) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS day, min(fetched_at) > ${prevSince}::timestamptz AS late
    FROM mentions WHERE project_id = ${projectId}`)).rows as { day: string | null; late: boolean | null }[];
  const collectingSince = first?.late ? first.day : null;

  const weekly = (await db.execute(sql`
    SELECT to_char(date_trunc('week', published_at AT TIME ZONE ${TZ}), 'YYYY-MM-DD') AS week,
           count(*) AS n, avg(sentiment_score) AS s
    FROM mentions
    WHERE ${scope} AND published_at >= ${winSince}::timestamptz
    GROUP BY 1 ORDER BY 1
  `)).rows as { week: string; n: number; s: number | null }[];

  // Temi: finestra recente vs precedente, stessa ampiezza (confronto onesto).
  const topicRows = (await db.execute(sql`
    WITH recent AS (
      SELECT t AS topic, count(*) AS n, avg(sentiment_score) AS s
      FROM mentions, jsonb_array_elements_text(topics) AS t
      WHERE ${scope} AND published_at >= ${nowSince}::timestamptz
      GROUP BY t
    ), prior AS (
      SELECT t AS topic, count(*) AS n, avg(sentiment_score) AS s
      FROM mentions, jsonb_array_elements_text(topics) AS t
      WHERE ${scope} AND published_at >= ${prevSince}::timestamptz
        AND published_at < ${nowSince}::timestamptz
      GROUP BY t
    )
    SELECT coalesce(r.topic, p.topic) AS topic,
           coalesce(r.n, 0) AS n_now, coalesce(p.n, 0) AS n_prev,
           r.s AS s_now, p.s AS s_prev
    FROM recent r FULL OUTER JOIN prior p ON r.topic = p.topic
    ORDER BY (coalesce(r.n, 0) + coalesce(p.n, 0)) DESC
    LIMIT 14
  `)).rows as { topic: string; n_now: number; n_prev: number; s_now: number | null; s_prev: number | null }[];

  const topics: TopicShift[] = topicRows.map((r) => {
    const nNow = Number(r.n_now), nPrev = Number(r.n_prev);
    const changePct = !collectingSince && nPrev > 0 ? Math.round(((nNow - nPrev) / nPrev) * 100) : null;
    const status: TopicShift['status'] =
      collectingSince ? 'stable'
        : nPrev === 0 && nNow >= 3 ? 'emerging'
        : changePct !== null && changePct >= 40 ? 'rising'
          : changePct !== null && changePct <= -40 ? 'declining'
            : 'stable';
    return {
      topic: r.topic, nNow, nPrev, changePct,
      sNow: r.s_now === null ? null : Math.round(Number(r.s_now) * 100) / 100,
      sPrev: r.s_prev === null ? null : Math.round(Number(r.s_prev) * 100) / 100,
      status,
    };
  });

  const sources = (await db.execute(sql`
    SELECT source, count(*) AS n, avg(sentiment_score) AS s
    FROM mentions
    WHERE ${scope} AND published_at >= ${winSince}::timestamptz
    GROUP BY source ORDER BY n DESC LIMIT 10
  `)).rows as { source: string; n: number; s: number | null }[];

  const peaks = (await db.execute(sql`
    SELECT to_char(published_at AT TIME ZONE ${TZ}, 'YYYY-MM-DD') AS day, count(distinct mentions.id) AS n,
           mode() WITHIN GROUP (ORDER BY t) AS topic
    FROM mentions LEFT JOIN LATERAL jsonb_array_elements_text(topics) AS t ON true
    WHERE ${scope} AND published_at >= ${winSince}::timestamptz
    GROUP BY 1 ORDER BY n DESC LIMIT 3
  `)).rows as { day: string; n: number; topic: string | null }[];

  // Elenco CHIUSO dei post citabili: l'AI potrà citare solo questi id.
  const citations = (await db.execute(sql`
    SELECT id, coalesce(title, left(content, 280)) AS title, source,
           to_char(published_at AT TIME ZONE ${TZ}, 'YYYY-MM-DD') AS date,
           sentiment, url, engagement_score AS engagement
    FROM mentions
    WHERE ${scope} AND published_at >= ${nowSince}::timestamptz
      AND coalesce(title, content) IS NOT NULL
    ORDER BY relevance DESC NULLS LAST, engagement_score DESC
    LIMIT 30
  `)).rows as Citation[];

  const narr = await getNarratives(projectId);

  return {
    days, compareDays: half, collectingSince,
    total: Number(totals?.total ?? 0),
    totalNow: Number(totals?.n_now ?? 0),
    totalPrev: Number(totals?.n_prev ?? 0),
    volumeChangePct: !collectingSince && Number(totals?.n_prev ?? 0) > 0
      ? Math.round(((Number(totals.n_now) - Number(totals.n_prev)) / Number(totals.n_prev)) * 100) : null,
    sentNow: totals?.s_now == null ? null : Math.round(Number(totals.s_now) * 100) / 100,
    sentPrev: totals?.s_prev == null ? null : Math.round(Number(totals.s_prev) * 100) / 100,
    weekly: weekly.map((w) => ({ week: w.week, n: Number(w.n), s: w.s === null ? null : Math.round(Number(w.s) * 100) / 100 })),
    topics,
    sources: sources.map((s) => ({ source: s.source, n: Number(s.n), s: s.s === null ? null : Math.round(Number(s.s) * 100) / 100 })),
    peaks: peaks.map((p) => ({ day: p.day, n: Number(p.n), topic: p.topic })),
    citations: citations.map((c) => ({ ...c, id: Number(c.id), engagement: Math.round(Number(c.engagement ?? 0)) })),
    narratives: narr.slice(0, 6).map((n) => ({
      title: n.title, stance: n.stance, coordinated: n.coordinated === 1, posts: n.mentionCount,
    })),
  };
}

const POV_SYSTEM = `You are a senior market analyst writing a Point of View that will be turned into PRESENTATION SLIDES.

You receive VERIFIED figures (already computed — never recompute or invent numbers) plus a CLOSED list of citable posts.

Produce 3-5 BLOCKS. Each block must work as one slide: a title that NAMES the idea, a paragraph with real substance, and the numbers that prove it.

Rules:
- "title": name the trend / innovation / concept, do not describe it vaguely. Max 8 words, specific and memorable. Not a generic label like "Growth" — something a reader remembers.
- "body": 3-4 full sentences of real substance — what is happening, what is driving it, why it matters for decisions. This is the slide narrative: no filler, no hedging clichés.
- "stats": 2-3 figures taken ONLY from the provided data, each with a short label. Use the exact values given (e.g. value "+43%", label "mentions vs previous 30 days"). Never invent a number. Name the period exactly as "recent_window" and "comparison" give it.
- When "comparison" is NOT AVAILABLE, never claim growth, a surge, a spike, a rise or a fall in volume or sentiment, in any field. Describe what is being said and how much of it there is.
- "citations": 1-3 post ids taken ONLY from the provided citable list.
- A fact from outside the figures (a price, a deal, a store count) must be written in a post you cite, about the same brand or company that post names. If posts disagree or it comes from one social post, say "reported".
- Be intellectually honest: also give counter-signals — what argues AGAINST the thesis, weak evidence, alternative readings.
- Set confidence honestly: "high" only when volume is meaningful AND the trend is consistent; "low" when the sample is thin.

Blocks may be interpretive and forward-looking, but must stay anchored to the given figures — flag them honestly with "medium" or "low" confidence, and never state a speculation as an established fact.

Open with an INTRO of 2-3 short paragraphs that sets up this specific point of view: what changed, why it matters now, what is at stake. Write it as an analyst briefing a client — concrete, no throat-clearing. Ground it: each paragraph cites the posts it rests on.

Respond ONLY with this JSON object:
{
  "headline": "<the overall thesis in one sentence>",
  "intro": [{
    "text": "<a paragraph of the opening argument>",
    "citations": [<post ids that support it>]
  }],
  "blocks": [{
    "title": "<the named idea — max 8 words>",
    "kind": "trend|innovation|concept|risk|opportunity",
    "body": "<3-4 substantial sentences>",
    "stats": [{ "value": "<figure>", "label": "<what it measures>" }],
    "confidence": "high|medium|low",
    "citations": [<post ids>]
  }],
  "counterSignals": [{ "point": "<what argues against or complicates the thesis>", "citations": [<post ids>] }],
  "implications": ["<so what — the stance to take>"],
  "watch": ["<leading indicator or open question to monitor>"]
}
3-5 blocks, 1-3 counter-signals, 2-4 implications, 2-4 watch items.`;

function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

/** Scarta ogni citazione che non punti a un post realmente fornito.
 *  Esportata perché è la garanzia anti-invenzione: va poter essere testata. */
export function validate(raw: unknown, allowed: Set<number>): PointOfView | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const ids = (v: unknown) => asArray(v).map(Number).filter((n) => allowed.has(n)).slice(0, 3);
  const str = (v: unknown, max = 400) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

  const KINDS = ['trend', 'innovation', 'concept', 'risk', 'opportunity'] as const;

  const blocks: PovBlock[] = asArray(o.blocks).map((s) => {
    const x = s as Record<string, unknown>;
    const c = String(x.confidence ?? 'medium').toLowerCase();
    const confidence: PovBlock['confidence'] = c === 'high' ? 'high' : c === 'low' ? 'low' : 'medium';
    const k = String(x.kind ?? 'trend').toLowerCase() as PovBlock['kind'];
    return {
      title: str(x.title, 120),
      kind: KINDS.includes(k) ? k : 'trend',
      body: str(x.body, 900),
      stats: asArray(x.stats).map((st) => {
        const y = st as Record<string, unknown>;
        return { value: str(y.value, 40), label: str(y.label, 90) };
      }).filter((st) => st.value && st.label).slice(0, 3),
      confidence,
      citations: ids(x.citations),
    };
  }).filter((s) => s.title && s.body).slice(0, 6);

  if (blocks.length === 0) return null;

  const intro: PovIntro[] = asArray(o.intro).map((i) => {
    const x = i as Record<string, unknown>;
    return {
      text: str(x.text, 900),
      citations: ids(x.citations),
    };
  }).filter((i) => i.text).slice(0, 4);

  return {
    headline: str(o.headline, 300) || blocks[0].title,
    intro,
    blocks,
    counterSignals: asArray(o.counterSignals).map((c) => {
      const x = c as Record<string, unknown>;
      return { point: str(x.point, 400), citations: ids(x.citations) };
    }).filter((c) => c.point).slice(0, 4),
    implications: asArray(o.implications).map((i) => str(i, 300)).filter(Boolean).slice(0, 5),
    watch: asArray(o.watch).map((i) => str(i, 300)).filter(Boolean).slice(0, 5),
    generatedAt: new Date().toISOString(),
  };
}

export type PovResult = {
  facts: FactPack;
  pov: PointOfView | null;
  /** Perché manca la tesi AI (il fact pack resta comunque disponibile).
   *  not_built = mai generata: basta premere il pulsante (o attendere il ciclo). */
  reason?: 'no_ai' | 'thin_data' | 'failed' | 'not_built';
};

/** v4: older arguments also leaned on academic papers, so they are not shown again.
 *  Chiave STABILE (senza data): la tesi resta finché non viene rigenerata, così
 *  aprire la pagina non costa nulla e non sparisce a mezzanotte. */
const povKey = (projectId: number, days: number, revision: string | null) =>
  `pov:v4:${projectId}:${days}${coverageCacheSuffix(revision)}`;
const translationKey = (key: string, locale: ContentLocale) => `${key}:tr:${locale}`;

/**
 * Legge una tesi salvata NORMALIZZANDOLA.
 *
 * I documenti in archivio possono venire da versioni precedenti del formato:
 * `intro`, per esempio, è stato aggiunto dopo, quindi le tesi generate prima
 * non ce l'hanno. Attraversarle come se fossero complete fa esplodere chi le
 * legge — ed è esattamente ciò che faceva fallire la traduzione con un 500.
 * Qualunque campo mancante diventa una lista vuota: chi legge non deve sapere
 * con quale versione è stato scritto quello che trova.
 */
async function readPov(key: string): Promise<PointOfView | null> {
  const raw = await getMeta<PointOfView>(key);
  if (!raw) return null;
  return {
    ...raw,
    intro: raw.intro ?? [],
    blocks: raw.blocks ?? [],
    counterSignals: raw.counterSignals ?? [],
    implications: raw.implications ?? [],
    watch: raw.watch ?? [],
  };
}

/** Una tesi più vecchia di 7 giorni è da rinfrescare (orizzonte 90 giorni). */
export const POV_MAX_AGE_DAYS = 7;
export function povAgeDays(pov: PointOfView): number {
  return Math.floor((Date.now() - new Date(pov.generatedAt).getTime()) / 86400_000);
}

/**
 * Versione per l'export: restituisce la tesi SOLO se già in cache e i numeri,
 * senza mai chiamare l'AI (un export non deve generare spesa a sorpresa).
 */
export async function getPovCached(projectId: number, days = 90): Promise<{ facts: FactPack; pov: PointOfView | null }> {
  const coverage = await loadProjectCoverage(projectId);
  const facts = await povFactPack(projectId, days, coverage);
  const pov = coverage.filters ? null : await readPov(povKey(projectId, days, coverage.revision));
  return { facts, pov };
}

/**
 * Point of View in SOLA LETTURA: numeri e la tesi già salvata.
 * Non chiama MAI l'AI — aprire la pagina non deve costare nulla. La tesi si
 * genera con buildPointOfView (pulsante) o dal ciclo settimanale.
 */
export async function getPointOfView(projectId: number, days = 90, preferredLocale?: ContentLocale): Promise<PovResult> {
  const coverage = await loadProjectCoverage(projectId);
  const facts = await povFactPack(projectId, days, coverage);
  const key = povKey(projectId, days, coverage.revision);
  let pov = coverage.filters ? null : await readPov(key);
  // Se esiste una traduzione aggiornata (stessa generatedAt dell'originale) nella
  // lingua richiesta, mostrarla al posto dell'originale — senza chiamare l'AI.
  if (pov && preferredLocale && (pov.locale ?? 'en') !== preferredLocale) {
    const translated = await readPov(translationKey(key, preferredLocale));
    if (translated && translated.generatedAt === pov.generatedAt) pov = translated;
  }
  if (pov) return { facts, pov };
  if (facts.total < 15) return { facts, pov: null, reason: 'thin_data' };
  return { facts, pov: null, reason: await claudeAvailable() ? 'not_built' : 'no_ai' };
}

/**
 * Rinfresca la tesi solo se manca o ha più di una settimana. Chiamata dal ciclo
 * giornaliero: di fatto genera una volta a settimana per progetto, perché una
 * vista a 90 giorni non cambia da un giorno all'altro (e ogni giro costa).
 */
export async function refreshPointOfViewIfStale(projectId: number, days = 90): Promise<boolean> {
  const { revision } = await loadProjectCoverage(projectId);
  const existing = await readPov(povKey(projectId, days, revision));
  if (existing && povAgeDays(existing) < POV_MAX_AGE_DAYS) return false;
  const { pov } = await buildPointOfView(projectId, days);
  return pov !== null;
}

/** Genera (e salva) la tesi: solo su richiesta esplicita o dal ciclo settimanale. */
export async function buildPointOfView(projectId: number, days = 90): Promise<PovResult> {
  const coverage = await loadProjectCoverage(projectId);
  const facts = await povFactPack(projectId, days, coverage);
  const project = await getCoverageProject(projectId);
  if (facts.total < 15) return { facts, pov: null, reason: 'thin_data' };

  const key = povKey(projectId, days, coverage.revision);
  if (!await claudeAvailable()) return { facts, pov: null, reason: 'no_ai' };

  const payload = {
    window_days: days,
    recent_window: `last ${facts.compareDays} days`,
    comparison: facts.collectingSince
      ? `NOT AVAILABLE. Monitoring began on ${facts.collectingSince}, so there is no earlier period to compare with.`
      : `previous ${facts.compareDays} days`,
    volume: facts.collectingSince ? { recent: facts.totalNow } : { recent: facts.totalNow, previous: facts.totalPrev, change_pct: facts.volumeChangePct },
    sentiment: facts.collectingSince ? { recent: facts.sentNow } : { recent: facts.sentNow, previous: facts.sentPrev },
    weekly_arc: facts.weekly.filter(({ week }) => !facts.collectingSince || week >= facts.collectingSince),
    topics: facts.collectingSince ? facts.topics.map(({ topic, nNow, sNow }) => ({ topic, mentions: nNow, sentiment: sNow })) : facts.topics,
    sources: facts.sources,
    peak_days: facts.peaks,
    narratives: facts.narratives,
    citable_posts: facts.citations.map((c) => ({
      id: c.id, title: c.title.slice(0, 280), source: c.source, date: c.date, sentiment: c.sentiment,
    })),
  };

  // Il payload va ridotto NEI DATI, non tagliando la stringa serializzata:
  // `JSON.stringify(payload).slice(0, N)` tronca a metà di una parentesi e
  // consegna al modello un JSON invalido — che su un progetto ricco (decine di
  // migliaia di mention, quindi più temi, più citazioni) scattava
  // sempre, mentre su un progetto piccolo non si notava perché il payload
  // stava già sotto la soglia. Si accorciano prima le parti meno portanti,
  // finché il tutto entra: la tesi si regge su volumi e temi; i post citabili
  // servono a corredare, non a decidere.
  const MAX_CHARS = 14000;
  const shrink = (): string => {
    const p = { ...payload };
    const steps: (() => void)[] = [
      () => { p.citable_posts = p.citable_posts.slice(0, 18); },
      () => { p.citable_posts = p.citable_posts.slice(0, 10); },
      () => { p.narratives = p.narratives.slice(0, 3); },
      () => { p.weekly_arc = p.weekly_arc.slice(-8); },
      () => { p.topics = p.topics.slice(0, 8); },
      () => { p.citable_posts = p.citable_posts.slice(0, 6); },
    ];
    let out = JSON.stringify(p);
    for (const step of steps) {
      if (out.length <= MAX_CHARS) break;
      step();
      out = JSON.stringify(p);
    }
    if (out.length > MAX_CHARS) {
      console.warn(`[pov] payload ancora ${out.length} caratteri dopo la riduzione: il modello riceverà meno contesto del previsto`);
    }
    return out;
  };

  const text = await callClaude(
    MODELS.sonnet, 'point_of_view', POV_SYSTEM,
    `Sector monitored: ${project?.name ?? 'n/a'}\n\n${shrink()}`,
    // Ampio, ma sempre sotto il maxDuration della route: se il modello è lento
    // vogliamo un errore nostro leggibile, non la funzione uccisa dalla piattaforma.
    // 4500 e non 3000: la tesi completa (titolo, introduzione, fino a 6
    // blocchi con statistiche e citazioni, contro-segnali, implicazioni,
    // cose da tenere d'occhio) su un settore ricco supera i 3000 token, e il
    // troncamento a metà JSON rendeva la risposta inutilizzabile — il modello
    // aveva lavorato, si era pagato il costo, e l'utente vedeva solo un errore.
    4500, true, 240_000,
  );
  // Tre modi diversi di fallire che l'utente vedeva come un unico messaggio
  // ("il modello ci ha messo troppo o non ha prodotto un argomento usabile"):
  // nessuna risposta, risposta non parsabile, risposta scartata dalla
  // validazione. Nei log vanno distinti, o non si sa cosa correggere.
  if (!text) {
    console.error('[pov] nessuna risposta dal modello (timeout, tetto di spesa o errore API)');
    return { facts, pov: null, reason: 'failed' };
  }

  try {
    const start = text.indexOf('{');
    const parsed = JSON.parse(text.slice(start, text.lastIndexOf('}') + 1));
    const pov = validate(parsed, new Set(facts.citations.map((c) => c.id)));
    if (!pov) {
      console.error(`[pov] risposta ricevuta (${text.length} caratteri) ma scartata dalla validazione`);
      return { facts, pov: null, reason: 'failed' };
    }
    pov.locale = await getContentLocale();
    await setMeta(key, pov);
    return { facts, pov };
  } catch (e) {
    // Questo ramo era l'unico dei tre a non lasciare traccia, ed era proprio
    // quello che scattava: la richiesta rispondeva 400 senza una riga di log,
    // rendendo il guasto invisibile. La causa tipica è una risposta troncata
    // dal tetto di token in uscita: il JSON si interrompe a metà e non è più
    // interpretabile. Si registrano la lunghezza e la coda del testo, che
    // insieme dicono subito se è un troncamento o un formato inatteso.
    console.error(`[pov] risposta non interpretabile (${text.length} caratteri): ${(e as Error).message}`);
    console.error(`[pov] coda della risposta: …${text.slice(-160)}`);
    return { facts, pov: null, reason: 'failed' };
  }
}

/**
 * Traduce la tesi già generata nella lingua richiesta — SENZA rifare l'analisi.
 * È l'azione delle bandierine: veloce ed economica (solo traduzione, modello
 * rapido), a differenza di "Rebuild the argument" che rilegge i dati e ragiona
 * di nuovo. Le citazioni restano quelle originali:
 * il modello non può inventarne di nuovi in traduzione.
 */
export async function translatePointOfView(
  projectId: number, days: number, locale: ContentLocale,
): Promise<{ pov: PointOfView | null; reason?: 'not_built' | 'no_ai' | 'failed' }> {
  const { revision } = await loadProjectCoverage(projectId);
  const key = povKey(projectId, days, revision);
  const canonical = await readPov(key);
  if (!canonical) return { pov: null, reason: 'not_built' };
  if ((canonical.locale ?? 'en') === locale) return { pov: canonical };

  const trKey = translationKey(key, locale);
  const cached = await readPov(trKey);
  if (cached && cached.generatedAt === canonical.generatedAt) return { pov: cached };

  if (!await claudeAvailable()) return { pov: null, reason: 'no_ai' };

  // Si traducono SOLO le stringhe, non il documento.
  //
  // Far riscrivere al modello l'intero JSON significava rispedire indietro anche
  // numeri, citazioni ed enum — che devono restare identici per definizione — e
  // l'uscita sfondava il tetto dei token troncando il JSON a metà: la traduzione
  // falliva sempre. Qui esce solo prosa, e il documento lo ricompone il codice:
  // meno della metà dei token, e citazioni e statistiche non possono derivare.
  const strings: string[] = [
    canonical.headline,
    ...canonical.intro.map((i) => i.text),
    ...canonical.blocks.flatMap((b) => [b.title, b.body, ...b.stats.map((s) => s.label)]),
    ...canonical.counterSignals.map((c) => c.point),
    ...canonical.implications,
    ...canonical.watch,
  ];

  const targetName = locale === 'it' ? 'Italian' : 'English';
  const system = `You translate market-analysis prose into ${targetName}.
You receive a JSON array of strings. Return ONLY a JSON array of translated strings:
- EXACTLY the same number of items, in the same order.
- Translate each item into natural, professional ${targetName}.
- Keep every number, percentage, date and proper name exactly as it appears.
- Never merge, split, reorder, drop or add items. An empty string stays an empty string.`;

  const text = await callClaude(
    MODELS.haiku, 'pov_translate', system, JSON.stringify(strings), 8000, false, 240_000,
  );
  if (!text) return { pov: null, reason: 'failed' };

  let out: unknown;
  try {
    out = JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1));
  } catch {
    return { pov: null, reason: 'failed' };
  }
  // Il disallineamento va rifiutato: ricomporre su un elenco di lunghezza
  // diversa sposterebbe le frasi sui blocchi sbagliati, in silenzio.
  if (!Array.isArray(out) || out.length !== strings.length) return { pov: null, reason: 'failed' };
  const t = out.map((s, i) => (typeof s === 'string' && s.trim() ? s.trim() : strings[i]));

  // Ricomposizione nello STESSO ordine in cui sono state estratte.
  let k = 0;
  const next = () => t[k++];
  const translated: PointOfView = {
    ...canonical,
    headline: next(),
    intro: canonical.intro.map((i) => ({ ...i, text: next() })),
    blocks: canonical.blocks.map((b) => ({
      ...b,
      title: next(),
      body: next(),
      stats: b.stats.map((s) => ({ ...s, label: next() })),
    })),
    counterSignals: canonical.counterSignals.map((c) => ({ ...c, point: next() })),
    implications: canonical.implications.map(() => next()),
    watch: canonical.watch.map(() => next()),
    generatedAt: canonical.generatedAt,
    locale,
  };

  await setMeta(trKey, translated);
  return { pov: translated };
}
