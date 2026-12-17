import { and, desc, eq } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { customReports } from '@/lib/db/schema';
import { callClaude, MODELS } from '@/lib/claude';
import { sourceLabel, type ExportData } from '@/lib/export-data';
import { ALL_SECTION_IDS, EXPORT_SECTIONS, type SectionId } from '@/lib/export-sections';
import type { CommentRole, ReportBlock, ReportPage, StudioRendered } from '@/lib/report-pdf';
import { studioFacts } from '@/lib/studio';

const ROLES: readonly string[] = ['intro', 'comment', 'synthesis', 'free'];

// ---------------------------------------------------------------------------
// Report personalizzati: scaletta + commenti.
//
// Regola non negoziabile, la stessa del Point of View: i NUMERI vengono
// dall'archivio, il MODELLO scrive solo la prosa. Per questo il commento AI
// non riceve mai le mention grezze: riceve un estratto di cifre già calcolate
// (sectionFacts) e ha il compito di interpretarle. Se il modello inventa un
// numero, quel numero non è nel documento — perché i grafici li disegna il
// codice, non lui.
// ---------------------------------------------------------------------------

export type { ReportBlock, ReportPage };

export type CustomReport = {
  id: number; projectId: number; title: string; days: number;
  pages: ReportPage[]; createdAt: Date; updatedAt: Date;
};

const SECTION_LABEL = new Map(EXPORT_SECTIONS.map((s) => [s.id as string, s.label]));

/** Scarta blocchi malformati: la scaletta arriva dal client e va ripulita. */
export function sanitizePages(input: unknown): ReportPage[] {
  if (!Array.isArray(input)) return [];
  return input.slice(0, 40).map((raw) => {
    const p = (raw ?? {}) as { title?: unknown; blocks?: unknown };
    const blocks: ReportBlock[] = Array.isArray(p.blocks)
      ? p.blocks.slice(0, 30).flatMap((b): ReportBlock[] => {
        const blk = (b ?? {}) as {
          type?: unknown; section?: unknown; text?: unknown; ai?: unknown;
          role?: unknown; chartId?: unknown;
        };
        if (blk.type === 'chart' && ALL_SECTION_IDS.includes(blk.section as SectionId)) {
          return [{ type: 'chart', section: blk.section as SectionId }];
        }
        if (blk.type === 'studio' && Number(blk.chartId) > 0) {
          return [{ type: 'studio', chartId: Number(blk.chartId) }];
        }
        if (blk.type === 'text' && typeof blk.text === 'string') {
          const role = ROLES.includes(blk.role as CommentRole) ? blk.role as CommentRole : undefined;
          return [{ type: 'text', text: blk.text.slice(0, 4000), ai: blk.ai === true, role }];
        }
        return [];
      })
      : [];
    return { title: typeof p.title === 'string' ? p.title.slice(0, 160) : '', blocks };
  });
}

export async function listReports(projectId: number): Promise<CustomReport[]> {
  const db = await getDb();
  const rows = await db.select().from(customReports)
    .where(eq(customReports.projectId, projectId))
    .orderBy(desc(customReports.updatedAt));
  return rows.map((r) => ({ ...r, pages: sanitizePages(r.pages) }));
}

export async function getReport(id: number, projectId: number): Promise<CustomReport | null> {
  const db = await getDb();
  const [r] = await db.select().from(customReports)
    .where(and(eq(customReports.id, id), eq(customReports.projectId, projectId)));
  return r ? { ...r, pages: sanitizePages(r.pages) } : null;
}

export async function createReport(projectId: number, title: string, days = 30): Promise<number> {
  const db = await getDb();
  const [r] = await db.insert(customReports).values({
    projectId, title: title.trim() || 'Untitled report', days,
    pages: [{ title: 'Page 1', blocks: [] }],
  }).returning({ id: customReports.id });
  return r.id;
}

export async function saveReport(
  id: number, projectId: number, patch: { title?: string; days?: number; pages?: unknown },
): Promise<void> {
  const db = await getDb();
  await db.update(customReports).set({
    ...(patch.title !== undefined ? { title: patch.title.trim() || 'Untitled report' } : {}),
    ...(patch.days !== undefined ? { days: Math.min(90, Math.max(1, patch.days)) } : {}),
    ...(patch.pages !== undefined ? { pages: sanitizePages(patch.pages) } : {}),
    updatedAt: new Date(),
  }).where(and(eq(customReports.id, id), eq(customReports.projectId, projectId)));
}

export async function deleteReport(id: number, projectId: number): Promise<void> {
  const db = await getDb();
  await db.delete(customReports)
    .where(and(eq(customReports.id, id), eq(customReports.projectId, projectId)));
}

// --- Le cifre che alimentano il commento ------------------------------------

const pct = (n: number, tot: number) => `${Math.round((n / (tot || 1)) * 100)}%`;

/**
 * Estratto numerico di una sezione, in righe brevi. È l'UNICA cosa che il
 * modello vede: niente testi delle mention, niente contesto inventabile.
 * Ritorna stringa vuota quando la sezione non ha dati.
 */
export function sectionFacts(d: ExportData, id: SectionId): string {
  switch (id) {
    case 'kpi': {
      const k = d.dashboard.kpi;
      return [
        `mentions in the last 7 days: ${k.total7}`,
        `average sentiment: ${k.avgSentiment === null ? 'not calculated yet' : k.avgSentiment.toFixed(2)} (scale -1..+1)`,
        `active sources: ${k.sources}`,
        `topics found: ${d.dashboard.topTopics.length}`,
      ].join('\n');
    }
    case 'kpiStandard': {
      const k = d.standard;
      if (!k.raw.cur.n) return '';
      const verdicts = new Map(d.reliability.verdicts.map((v) => [v.id, v.verdict]));
      const lines = [`period ${k.current.from.toISOString().slice(0, 10)} → ${k.current.to.toISOString().slice(0, 10)}, compared with the previous ${k.current.days} days`];
      for (const x of k.kpis) {
        if (x.value === null) { lines.push(`${x.label}: not available (${x.note ?? 'no data'})`); continue; }
        const dlt = x.deltaPct !== null ? `, change ${x.deltaPct.toFixed(1)}%`
          : x.delta !== null ? `, change ${x.delta.toFixed(1)} ${x.unit === 'pct' || x.unit === 'points' ? 'points' : ''}` : '';
        lines.push(`${x.label}: ${x.value.toFixed(x.unit === 'count' ? 0 : 2)}${dlt}; reliability: ${verdicts.get(x.id) ?? 'n/a'}`);
      }
      for (const c of k.channels.slice(0, 6)) {
        lines.push(`channel ${sourceLabel(c.source)}: ${c.mentions} mentions${c.previousMentions === 0 ? ' (new source in this period)' : ''}, NSS ${c.nss === null ? 'n/a' : c.nss.toFixed(0)}`);
      }
      for (const c of k.competitive) {
        lines.push(`${c.name}${c.isOwnBrand ? ' (brand)' : ''}: SOV ${c.sov?.toFixed(1) ?? 'n.d.'}%, SOE ${c.soe?.toFixed(1) ?? 'n.d.'}%, NSS ${c.nss?.toFixed(0) ?? 'n.d.'}`);
      }
      lines.push(...k.notes);
      return lines.join('\n');
    }
    case 'reliability': {
      const r = d.reliability;
      if (!d.standard.raw.cur.n) return '';
      // Il commento deve rispettare questi limiti: sono le cose che i numeri
      // NON permettono di dire, e il modello le riceve come fatti.
      return [
        `overall verdict on the data: ${r.overall} (${r.overallReason})`,
        ...r.findings.map((f) => `finding (${f.severity}): ${f.observation} — ${f.evidence}`),
        ...r.cannotSay.map((c) => `vincolo: ${c}`),
      ].join('\n');
    }
    case 'health': {
      const t = d.health.theme;
      if (!t.total) return '';
      const lines = [`market health index: ${t.score}/100 (${t.grade}), from ${t.total} mentions`];
      lines.push(...t.components.map((c) => `componente ${c.label}: ${c.value}`));
      if (d.health.brand) lines.push(`brand ${d.health.brand.name}: ${d.health.brand.health.score}/100, gap to the market ${d.health.brand.health.score - t.score}`);
      for (const c of d.health.compare) lines.push(`health ranking ${c.name}${c.isBrand ? ' (brand)' : ''}: ${c.score}`);
      return lines.join('\n');
    }
    case 'trends':
      return d.trends.slice(0, 8).map((t) => `topic "${t.topic}": ${t.n24} mentions in 24h, acceleration x${t.score.toFixed(1)}`).join('\n');
    case 'volume': {
      const rows = d.dashboard.volumeByDay.map((r) => ({ ...r, n: Number(r.n) }));
      if (!rows.length) return '';
      const perDay = new Map<string, number>();
      const perSource = new Map<string, number>();
      for (const r of rows) {
        perDay.set(r.day, (perDay.get(r.day) ?? 0) + r.n);
        perSource.set(r.source, (perSource.get(r.source) ?? 0) + r.n);
      }
      const days = [...perDay.entries()].sort((a, b) => a[0].localeCompare(b[0]));
      const peak = [...perDay.entries()].sort((a, b) => b[1] - a[1])[0];
      const tot = [...perDay.values()].reduce((s, n) => s + n, 0);
      return [
        `total volume in the period: ${tot} mentions over ${days.length} days`,
        `daily average: ${Math.round(tot / days.length)}`,
        `peak day: ${peak[0]} with ${peak[1]} mentions`,
        `first and last day: ${days[0][0]} = ${days[0][1]}, ${days[days.length - 1][0]} = ${days[days.length - 1][1]}`,
        ...[...perSource.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)
          .map(([s, n]) => `source ${sourceLabel(s)}: ${n} (${pct(n, tot)})`),
      ].join('\n');
    }
    case 'sentiment': {
      const tot = d.dashboard.sentimentDist.reduce((s, r) => s + r.n, 0);
      if (!tot) return '';
      return d.dashboard.sentimentDist.map((r) => `${r.sentiment}: ${r.n} (${pct(r.n, tot)})`).join('\n');
    }
    case 'topics':
      return d.dashboard.topTopics.slice(0, 12).map((t) => `topic "${t.topic}": ${Number(t.n)} mention`).join('\n');
    case 'emotions':
      return d.emotions.map((e) => `emozione ${e.emotion}: ${e.value}`).join('\n');
    case 'momentum':
      return d.momentum.slice(0, 12).map((p) => `topic "${p.topic}": volume ${p.volume}, acceleration ${p.acceleration}%, quadrant ${p.quadrant}`).join('\n');
    case 'flow': {
      const lbl = new Map(d.flow.nodes.map((n) => [n.key, n.label]));
      return [...d.flow.links].sort((a, b) => b.value - a.value).slice(0, 14)
        .map((l) => `${lbl.get(l.source) ?? l.source} -> ${lbl.get(l.target) ?? l.target}: ${l.value}`).join('\n');
    }
    case 'constellation': {
      const terms = d.constellation.nodes.slice(0, 14).map((n) => `termine "${n.term}": ${n.freq}`);
      const edges = d.constellation.edges.slice(0, 8).map((e) => `co-occorrenza ${e.a} + ${e.b}: ${e.weight}`);
      return [...terms, ...edges].join('\n');
    }
    case 'geo':
      return d.geo.slice(0, 12).map((g) => `country ${g.country}: ${g.volume} mentions (${g.share}%), sentiment ${g.sentiment === null ? 'n/a' : g.sentiment.toFixed(2)}`).join('\n');
    case 'crisis': {
      const pk = d.crisis.peak;
      if (!pk) return '';
      return [
        `risk: ${d.crisis.risk}/100 (${d.crisis.level})`,
        ...d.crisis.drivers.map((x) => `driver ${x.label}: +${x.value}`),
        `peak day ${pk.day}: ${pk.volume} mentions, ${pk.negShare}% negative, sentiment ${pk.sentiment}`,
        ...pk.topics.map((t) => `peak topic "${t.topic}": ${t.n}`),
      ].join('\n');
    }
    case 'benchmark': {
      const tot = d.benchmark.reduce((s, r) => s + r.total, 0);
      if (!tot) return '';
      return d.benchmark.map((r) => `${r.entity.name}: ${r.total} mention (${pct(r.total, tot)}), sentiment ${r.avgSentiment === null ? 'n/d' : r.avgSentiment.toFixed(2)}`).join('\n');
    }
    case 'sov': {
      if (!d.sov.entities.length) return '';
      const totals = d.sov.entities.map((e) => ({ e, n: d.sov.days.reduce((s, x) => s + Number(x[e] ?? 0), 0) }));
      const grand = totals.reduce((s, t) => s + t.n, 0);
      const half = Math.floor(d.sov.days.length / 2);
      return totals.sort((a, b) => b.n - a.n).map((t) => {
        const first = d.sov.days.slice(0, half).reduce((s, x) => s + Number(x[t.e] ?? 0), 0);
        const second = d.sov.days.slice(half).reduce((s, x) => s + Number(x[t.e] ?? 0), 0);
        return `${t.e}: ${t.n} mentions (${pct(t.n, grand)}), first half of the period ${first} vs second half ${second}`;
      }).join('\n');
    }
    case 'audience': {
      const lines = d.audience.communities.slice(0, 10).map((c) => `community ${c.community ?? 'n/a'} on ${sourceLabel(c.source)}: ${c.n}`);
      lines.push(...d.audience.languages.slice(0, 8).map((l) => `language ${l.language}: ${l.n}`));
      return lines.join('\n');
    }
    case 'network':
      return [...d.network.nodes].sort((a, b) => b.engagement - a.engagement).slice(0, 12)
        .map((n) => `author ${n.label} (${n.community}): ${n.posts} posts, engagement ${n.engagement}`).join('\n');
    case 'pyramid':
      return [
        `the top level holds ${d.pyramid.topConcentration}% of reach`,
        ...d.pyramid.tiers.map((t) => `level ${t.label}: ${t.authors} authors, ${t.sharePct}% of reach`),
      ].join('\n');
    case 'content':
      return d.ratings.slice(0, 10)
        .map((r) => `[${sourceLabel(r.source)}] engagement ${Math.round(r.engagementScore)} — ${(r.title || r.content).slice(0, 90)}`).join('\n');
    case 'pov': {
      const p = d.pov.pov;
      if (!p) return '';
      return [p.headline, ...p.blocks.map((b) => `${b.title}: ${b.stats.map((s) => `${s.value} ${s.label}`).join(', ')}`)].join('\n');
    }
    case 'narratives':
      return d.narratives.slice(0, 8).map((n) => `narrative "${n.title}" (${n.stance ?? 'neutral'}${n.coordinated ? ', coordinated' : ''}): ${n.mentionCount} post`).join('\n');
    case 'timeline':
      return d.timeline.slice(0, 12).map((e) => `${new Date(e.eventDate).toLocaleDateString('en-GB')}: ${e.title}`).join('\n');
    case 'alerts':
      return d.alerts.slice(0, 10).map((a) => `[${a.severity}] ${a.message}`).join('\n');
    case 'brief':
      return d.briefs[0] ? d.briefs[0].content.slice(0, 2500) : '';
    case 'mentions':
      return `${d.allMentions.length} mentions in the period, the latest on ${d.allMentions[0] ? new Date(d.allMentions[0].publishedAt).toLocaleDateString('en-GB') : 'n/a'}`;

    case 'people':
      return d.people.ranking.map((r) => [
        `${r.name}:`,
        r.followers === null ? null : `${r.followers.toLocaleString('en-GB')} follower`,
        r.perMonth === null ? null : `${r.perMonth} items a month`,
        r.engagement === null ? null : `average engagement ${Math.round(r.engagement)}`,
      ].filter(Boolean).join(' ')).join('\n');

    case 'peopleGrowth':
      return d.people.cards.filter((p) => p.followers).map((p) => {
        const f = p.followers!;
        const start = f.latest - f.gained;
        const pct = start > 0 ? Math.round((f.gained / start) * 100) : null;
        return `${p.name}: from ${start.toLocaleString('en-GB')} to ${f.latest.toLocaleString('en-GB')} followers `
          + `(${f.gained >= 0 ? '+' : ''}${f.gained.toLocaleString('en-GB')}${pct === null ? '' : `, ${pct >= 0 ? '+' : ''}${pct}%`}) `
          + `between ${f.from} and ${f.to}`;
      }).join('\n');

    case 'peopleDetail':
      return d.people.cards.map((p) => {
        const bits: string[] = [];
        if (p.rhythm) {
          bits.push(`publishes ${p.rhythm.perMonth} times a month over ${p.rhythm.months} months`
            + (p.rhythm.trend === null ? '' : `, trend ${p.rhythm.trend >= 0 ? '+' : ''}${p.rhythm.trend}%`));
        }
        for (const a of p.averages.slice(0, 3)) bits.push(`${a.metric} ${a.value}`);
        if (p.formats[0]) bits.push(`best format: ${p.formats[0].name} (average engagement ${p.formats[0].avgEngagement} over ${p.formats[0].posts} items)`);
        if (p.audience[0]) {
          bits.push(`audience by ${p.audience[0].dimension}: `
            + p.audience[0].rows.slice(0, 3).map((r) => `${r.name} ${(r.share * 100).toFixed(0)}%`).join(', '));
        }
        return bits.length ? `${p.name}: ${bits.join(' · ')}` : '';
      }).filter(Boolean).join('\n');

    default:
      return '';
  }
}

// Un commento che PRESENTA un grafico e uno che lo COMMENTA non sono lo
// stesso testo spostato: il primo prepara la lettura senza bruciare la
// conclusione, il secondo la trae. Chiederli con lo stesso prompt produceva
// due paragrafi che dicevano la stessa cosa due volte.
const RULES = `Vincoli assoluti:
- NON inventare cifre, percentuali, date o nomi che non compaiono nei dati ricevuti;
- niente formule di apertura tipo "questo grafico mostra", entra subito nel merito;
- niente elenchi puntati, niente markdown: prosa continua.`;

const SYSTEM_BASE = 'Sei un analista di media intelligence. Ricevi le CIFRE già calcolate dei grafici di una pagina di report.';

const SYSTEM: Record<'intro' | 'comment' | 'both' | 'synthesis', string> = {
  intro: `${SYSTEM_BASE}
Per ogni grafico scrivi una PRESENTAZIONE di 1-2 frasi, da mettere PRIMA del grafico:
- di' che cosa il lettore sta per guardare e perché quel grafico è in questa pagina;
- puoi anticipare l'ordine di grandezza, ma NON la conclusione: quella arriva dopo il grafico.
${RULES}
Rispondi SOLO con un oggetto JSON { "id_sezione": { "intro": "..." }, ... } con gli id ricevuti.`,

  comment: `${SYSTEM_BASE}
Per ogni grafico scrivi un COMMENTO di 2-4 frasi, da mettere DOPO il grafico:
- parti da ciò che il grafico mostra davvero, citando i numeri che ti sono stati dati;
- di' che cosa significa per chi legge (implicazione), non limitarti a ripetere la classifica;
- segnala l'eventuale anomalia o il dato controintuitivo, se c'è.
${RULES}
Rispondi SOLO con un oggetto JSON { "id_sezione": { "comment": "..." }, ... } con gli id ricevuti.`,

  both: `${SYSTEM_BASE}
Per ogni grafico scrivi DUE testi distinti, che non devono ripetersi a vicenda:
- "intro": 1-2 frasi da mettere PRIMA del grafico. Dice che cosa si sta per guardare e perché.
  NON anticipa la conclusione.
- "comment": 2-4 frasi da mettere DOPO il grafico. Legge i numeri, ne trae l'implicazione per
  chi legge e segnala l'anomalia se c'è.
${RULES}
Rispondi SOLO con un oggetto JSON { "id_sezione": { "intro": "...", "comment": "..." }, ... } con gli id ricevuti.`,

  synthesis: `${SYSTEM_BASE}
Scrivi UN SOLO testo di 3-5 frasi che chiude la pagina mettendo in RELAZIONE i grafici ricevuti:
- che cosa dicono INSIEME, che nessuno di loro direbbe da solo;
- dove si rafforzano e dove si contraddicono;
- chiudi con la conseguenza pratica per chi legge.
Non riassumere i grafici uno per uno: quella è già stata fatta.
${RULES}
Rispondi SOLO con un oggetto JSON { "synthesis": "..." }.`,
};

type Parsed = Record<string, unknown>;

/** Estrae il primo oggetto JSON dalla risposta. */
function parseObject(text: string | null): Parsed | null {
  if (!text) return null;
  const cleaned = text.replace(/```json|```/g, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1)) as Parsed;
  } catch (e) {
    console.warn('[report] commento AI non interpretabile:', (e as Error).message, cleaned.slice(-160));
    return null;
  }
}

const str = (v: unknown): string | undefined =>
  (typeof v === 'string' && v.trim() ? v.trim() : undefined);

export type GeneratedComment = { intro?: string; comment?: string };
export type CommentRequest = 'intro' | 'comment' | 'both' | 'synthesis';

/**
 * I commenti per i grafici di una pagina, in una sola chiamata: dieci grafici
 * commentati costano una richiesta, non dieci. Le sezioni senza dati non
 * vengono nemmeno inviate al modello.
 */
export async function generateComments(
  data: ExportData, sections: SectionId[], role: CommentRequest = 'comment',
  /**
   * I grafici di Studio Graph da commentare, già eseguiti. Entrano nella stessa
   * chiamata dei grafici di serie: per il modello sono materiale identico —
   * cifre calcolate dal database — e commentarli separatamente costerebbe una
   * richiesta in più senza far vedere la pagina intera.
   */
  studio: { id: number; chart: StudioRendered }[] = [],
): Promise<{
  comments: Record<string, GeneratedComment>; synthesis?: string;
  empty: SectionId[];
  /** Grafici di Studio Graph senza cifre da descrivere nel loro periodo. */
  emptyStudio: number[];
  available: boolean;
  /** Nessuna sezione aveva cifre da descrivere: il modello non è stato chiamato. */
  noFacts?: boolean;
}> {
  const empty: SectionId[] = [];
  const emptyStudio: number[] = [];
  const parts: string[] = [];
  for (const id of sections) {
    const facts = sectionFacts(data, id);
    if (!facts.trim()) { empty.push(id); continue; }
    parts.push(`### ${id} — ${SECTION_LABEL.get(id) ?? id}\n${facts}`);
  }
  for (const { id, chart } of studio) {
    const facts = studioFacts(chart);
    if (!facts.trim()) { emptyStudio.push(id); continue; }
    parts.push(`### studio:${id} — ${chart.title}\n${facts}`);
  }
  // Nessun fatto da mandare: NON si chiama il modello, e non gli si dà la
  // colpa. Dire "il modello non ha risposto" per una chiamata mai partita
  // manda l'utente a premere "riprova" all'infinito.
  if (!parts.length) return { comments: {}, empty, emptyStudio, available: true, noFacts: true };

  const user = `Project: ${data.project.name}\nTopic followed: ${data.project.keywords.join(', ')}\n\n${parts.join('\n\n')}`;
  // La sintesi è un testo solo: non serve lo stesso tetto di token dei
  // commenti, che crescono con il numero di grafici.
  const maxTokens = role === 'synthesis' ? 700 : 2000;
  const text = await callClaude(MODELS.sonnet, `report-${role}`, SYSTEM[role], user, maxTokens, true);
  if (text === null) return { comments: {}, empty, emptyStudio, available: false };

  const obj = parseObject(text) ?? {};
  if (role === 'synthesis') {
    return { comments: {}, synthesis: str(obj.synthesis), empty, emptyStudio, available: true };
  }
  const comments: Record<string, GeneratedComment> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (!v || typeof v !== 'object') continue;
    const o = v as Parsed;
    const entry: GeneratedComment = { intro: str(o.intro), comment: str(o.comment) };
    if (entry.intro || entry.comment) comments[k] = entry;
  }
  return { comments, empty, emptyStudio, available: true };
}
