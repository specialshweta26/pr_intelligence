import { agilitasMentionWhere } from '@/lib/agilitas-scope-server';
import type { AgilitasScope } from '@/lib/agilitas-scope';
import { loadProjectCoverage } from '@/lib/one8-coverage';
import { and, desc, eq, gte, lt, sql } from 'drizzle-orm';
import { getDb, getMeta, setMeta } from '@/lib/db';
import { mentions, periodicReports, projects } from '@/lib/db/schema';
import { buildPointOfView, getPovCached, povAgeDays, type FactPack, type PointOfView } from '@/lib/pov';
import { collectExportData, sourceLabel, type ExportData, type Project } from '@/lib/export-data';
import { SECTION_RENDERERS, type ReportPage } from '@/lib/report-pdf';
import type { SectionId } from '@/lib/export-sections';

// ---------------------------------------------------------------------------
// Report periodico: POV + Brief + i numeri del periodo.
//
// Non è un secondo motore di documenti: è una SCALETTA generata, che passa
// dallo stesso renderer PDF del report personalizzato. Un ritocco grafico lì
// arriva qui da solo.
//
// Sul Point of View vale la politica scelta (opzione A): le cadenze brevi
// RIUSANO la tesi già in cache invece di generarne una nuova ogni volta —
// una tesi di fondo che regge una settimana è realistica, e generarne una per
// ogni cadenza attiva su ogni progetto sarebbe la voce di spesa principale
// dell'app. Dal mensile in su si genera una tesi fresca sulla finestra giusta.
//
// In cambio, la provenienza è SEMPRE dichiarata nel documento: quando la tesi
// è stata scritta, su quale finestra, su quante mention e se è stata riusata.
// Un lettore deve poter distinguere una tesi di stamattina da una di sei
// giorni fa, perché nel frattempo il mercato può essersi mosso.
// ---------------------------------------------------------------------------

export type Cadence =
  | 'daily' | 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'semiannual' | 'annual';

export const CADENCES: {
  key: Cadence; label: string; days: number;
  /** Finestra della tesi. null = riusa quella in cache, non generarne una nuova. */
  povDays: number | null;
}[] = [
  { key: 'daily', label: 'Daily', days: 1, povDays: null },
  { key: 'weekly', label: 'Weekly', days: 7, povDays: null },
  { key: 'biweekly', label: 'Every two weeks', days: 14, povDays: null },
  { key: 'monthly', label: 'Monthly', days: 30, povDays: 30 },
  { key: 'quarterly', label: 'Quarterly', days: 90, povDays: 90 },
  { key: 'semiannual', label: 'Half-yearly', days: 180, povDays: 180 },
  { key: 'annual', label: 'Yearly', days: 365, povDays: 365 },
];

export const CADENCE = new Map(CADENCES.map((c) => [c.key, c]));
export const isCadence = (v: unknown): v is Cadence => CADENCE.has(v as Cadence);

/** Da dove viene la tesi che il lettore sta leggendo. Sempre stampata. */
export type Provenance = {
  povGeneratedAt: string | null;
  povAgeDays: number | null;
  povWindowDays: number | null;
  povMentions: number | null;
  povSources: number | null;
  /** true = tesi riusata dalla cache; false = generata per questo report. */
  povReused: boolean;
  periodFrom: string;
  periodTo: string;
  periodMentions: number;
  generatedAt: string;
  agilitasSource?: string | null;
};

export type PeriodicReport = {
  id: number; projectId: number; cadence: Cadence;
  periodStart: string; periodEnd: string;
  pages: ReportPage[]; provenance: Provenance; pov: PointOfView | null; createdAt: Date;
};

const fmt = (d: Date) => d.toISOString().slice(0, 10);
const itDate = (s: string) => new Date(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

/** I numeri del periodo, da SQL. Nessun modello li tocca. */
async function periodStats(projectId: number, from: Date, to: Date, filters: AgilitasScope | null = null) {
  const db = await getDb();
  const { where: scope } = await loadProjectCoverage(projectId, 'unfiltered');
  const span = to.getTime() - from.getTime();
  const prevFrom = new Date(from.getTime() - span);

  const window = and(
    scope, agilitasMentionWhere(filters, 'source'),
    gte(mentions.publishedAt, from),
    lt(mentions.publishedAt, to),
  );

  const [[now], [prev], peak, bySource] = await Promise.all([
    db.select({
      n: sql<number>`count(*)`,
      s: sql<number | null>`avg(${mentions.sentimentScore})`,
      sources: sql<number>`count(distinct ${mentions.source})`,
      authors: sql<number>`count(distinct ${mentions.author})`,
    }).from(mentions).where(window),
    db.select({ n: sql<number>`count(*)` }).from(mentions).where(and(
      scope, agilitasMentionWhere(filters, 'source'),
      gte(mentions.publishedAt, prevFrom),
      lt(mentions.publishedAt, from),
    )),
    db.select({
      day: sql<string>`to_char(${mentions.publishedAt}, 'YYYY-MM-DD')`,
      n: sql<number>`count(*)`,
    }).from(mentions).where(window)
      .groupBy(sql`1`).orderBy(desc(sql`2`)).limit(1),
    db.select({ source: mentions.source, n: sql<number>`count(*)` })
      .from(mentions).where(window).groupBy(mentions.source).orderBy(desc(sql`2`)).limit(3),
  ]);

  const total = Number(now?.n ?? 0);
  const before = Number(prev?.n ?? 0);
  return {
    total,
    prev: before,
    changePct: before > 0 ? Math.round(((total - before) / before) * 100) : null,
    sentiment: now?.s === null || now?.s === undefined ? null : Number(now.s),
    sources: Number(now?.sources ?? 0),
    authors: Number(now?.authors ?? 0),
    peak: peak[0] ? { day: peak[0].day, n: Number(peak[0].n) } : null,
    topSources: bySource.map((r) => ({ source: r.source, n: Number(r.n) })),
  };
}

/** L'apertura del report: prosa deterministica, costruita sui numeri appena letti. */
function periodSummary(stats: Awaited<ReturnType<typeof periodStats>>, from: string, to: string): string {
  const parts: string[] = [
    `From ${itDate(from)} to ${itDate(to)} Agilitas Brand Intelligence collected ${stats.total.toLocaleString('en-GB')} mentions`
    + (stats.changePct === null
      ? ' (there is no earlier period to compare with)'
      : `, ${stats.changePct >= 0 ? '+' : ''}${stats.changePct}% on the previous period, which had ${stats.prev.toLocaleString('en-GB')}`)
    + `, from ${stats.sources} sources and ${stats.authors.toLocaleString('en-GB')} distinct authors.`,
  ];
  if (stats.sentiment !== null) {
    const label = stats.sentiment > 0.15 ? 'leaning positive'
      : stats.sentiment < -0.15 ? 'leaning negative' : 'broadly neutral';
    parts.push(`Average sentiment for the period is ${stats.sentiment.toFixed(2)} on a scale from -1 to +1: ${label}.`);
  }
  if (stats.peak) {
    parts.push(`The busiest day was ${itDate(stats.peak.day)}, with ${stats.peak.n.toLocaleString('en-GB')} mentions.`);
  }
  if (stats.topSources.length) {
    parts.push(`The sources that weighed most: ${stats.topSources.map((s) => `${sourceLabel(s.source)} (${s.n.toLocaleString('en-GB')})`).join(', ')}.`);
  }
  return parts.join(' ');
}

/** La nota di provenienza della tesi. È il requisito esplicito: mai omessa. */
function provenanceNote(p: Provenance): string {
  if (!p.povGeneratedAt) {
    return 'No thesis (Point of View) was available when this report was generated, '
      + 'so this document holds only the numbers and facts of the period. '
      + `Period covered: from ${itDate(p.periodFrom)} to ${itDate(p.periodTo)}, ${p.periodMentions.toLocaleString('en-GB')} mentions.`;
  }
  const when = new Date(p.povGeneratedAt).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short' });
  const age = p.povAgeDays === 0 ? 'today'
    : p.povAgeDays === 1 ? 'ieri' : `${p.povAgeDays} days ago`;
  return `Where the thesis comes from: Point of View ${p.povReused ? 'reused' : 'generated for this report'} on ${when} (${age}), `
    + `over a window of ${p.povWindowDays} days that held ${(p.povMentions ?? 0).toLocaleString('en-GB')} mentions `
    + `from ${p.povSources ?? 0} sources. `
    + (p.povReused
      ? 'It was not rewritten for this period: the underlying reading is the current one, while the numbers on the previous pages belong to this report’s period.'
      : 'It was written from the window stated here, not from the whole archive.')
    + ` This report covers ${itDate(p.periodFrom)} to ${itDate(p.periodTo)} and holds ${p.periodMentions.toLocaleString('en-GB')} mentions.`;
}

/** Le sezioni che compongono un'edizione, nell'ordine. Quelle senza dati saltano. */
const OUTLINE: { title: string; sections: SectionId[] }[] = [
  { title: 'The period in numbers', sections: ['kpi', 'kpiStandard', 'volume', 'sentiment', 'topics'] },
  { title: 'How solid the numbers are', sections: ['reliability'] },
  { title: 'The thesis', sections: ['pov'] },
  { title: 'The facts of the period', sections: ['brief', 'alerts', 'timeline'] },
  { title: 'The comparison', sections: ['benchmark', 'sov'] },
];

/**
 * Genera un'edizione: legge i numeri, decide la tesi secondo la cadenza e
 * compone la scaletta. Non salva: pensarci al chiamante.
 */
export async function buildPeriodicReport(project: Project, cadence: Cadence, filters: AgilitasScope | null = null): Promise<{
  periodStart: string; periodEnd: string; pages: ReportPage[]; provenance: Provenance;
  pov: PointOfView | null;
}> {
  const spec = CADENCE.get(cadence)!;
  if (filters) {
    const stats = await periodStats(project.id, new Date(filters.from), new Date(filters.to), filters);
    const provenance: Provenance = {
      povGeneratedAt: null, povAgeDays: null, povWindowDays: null, povMentions: null, povSources: null,
      povReused: false, periodFrom: filters.start, periodTo: filters.end, periodMentions: stats.total,
      generatedAt: new Date().toISOString(), agilitasSource: filters.source ?? null,
    };
    const scopeLabel = filters.source ?? 'All sources';
    return { periodStart: filters.start, periodEnd: filters.end, provenance, pov: null, pages: [{
      title: 'Coverage in the selected period',
      blocks: [
        { type: 'text', role: 'intro', text: `${project.name} · ${filters.start} to ${filters.end} IST · ${scopeLabel}` },
        { type: 'text', role: 'free', text: `${stats.total} matching mentions from ${stats.sources} sources. The preceding period of equal duration contained ${stats.prev} mentions.` },
        { type: 'text', role: 'free', text: stats.topSources.map(({ source, n }) => `${source} · ${n}`).join('\n') || 'No matching source records.' },
      ],
    }] };
  }
  const to = new Date();
  const from = new Date(to.getTime() - spec.days * 86400_000);

  const [stats, data] = await Promise.all([
    periodStats(project.id, from, to),
    collectExportData(project, spec.days),
  ]);

  // La tesi: riusata per le cadenze brevi, fresca dal mensile in su.
  let pov: PointOfView | null = null;
  let facts: FactPack | null = null;
  let reused = true;
  if (spec.povDays === null) {
    const cached = await getPovCached(project.id, 90);
    pov = cached.pov;
    facts = cached.facts;
  } else {
    const built = await buildPointOfView(project.id, spec.povDays);
    pov = built.pov;
    facts = built.facts;
    reused = false;
    // Una generazione fallita (chiave assente, tetto di spesa) non deve far
    // fallire il report: si ripiega sulla tesi in cache e lo si dichiara.
    if (!pov) {
      const cached = await getPovCached(project.id, 90);
      pov = cached.pov;
      if (pov) { facts = cached.facts; reused = true; }
    }
  }

  const provenance: Provenance = {
    povGeneratedAt: pov?.generatedAt ?? null,
    povAgeDays: pov ? povAgeDays(pov) : null,
    povWindowDays: pov ? (reused ? 90 : spec.povDays) : null,
    // Senza tesi non esiste "su quanti dati è stata scritta": lasciare qui i
    // numeri del fact pack farebbe sembrare che una tesi ci fosse.
    povMentions: pov ? facts?.total ?? null : null,
    povSources: pov ? facts?.sources.length ?? null : null,
    povReused: reused,
    periodFrom: fmt(from),
    periodTo: fmt(to),
    periodMentions: stats.total,
    generatedAt: new Date().toISOString(),
  };

  // La tesi in cache è quella del progetto, non del periodo: se il report la
  // riusa, il PDF deve mostrarla comunque, quindi si inietta nei dati passati
  // al renderer invece di lasciarlo leggere una cache diversa.
  const withPov: ExportData = { ...data, pov: { facts: facts ?? data.pov.facts, pov } };

  const pages: ReportPage[] = [];
  for (const group of OUTLINE) {
    const sections = group.sections.filter((s) => SECTION_RENDERERS[s].has(withPov));
    if (!sections.length && group.title !== 'The thesis') continue;
    const page: ReportPage = { title: group.title, blocks: [] };
    if (group.title === 'The period in numbers') {
      page.blocks.push({ type: 'text', text: periodSummary(stats, fmt(from), fmt(to)), role: 'intro' });
    }
    page.blocks.push(...sections.map((s) => ({ type: 'chart' as const, section: s })));
    // La provenienza chiude la pagina della tesi: sta accanto a ciò che qualifica.
    if (group.title === 'The thesis') {
      page.blocks.push({ type: 'text', text: provenanceNote(provenance), role: 'free' });
    }
    if (page.blocks.length) pages.push(page);
  }

  return { periodStart: fmt(from), periodEnd: fmt(to), pages, provenance, pov };
}

// --- Archivio delle edizioni ------------------------------------------------

export async function saveEdition(
  projectId: number, cadence: Cadence,
  built: Awaited<ReturnType<typeof buildPeriodicReport>>,
): Promise<number> {
  const db = await getDb();
  const [row] = await db.insert(periodicReports).values({
    projectId, cadence,
    periodStart: built.periodStart, periodEnd: built.periodEnd,
    pages: built.pages, provenance: built.provenance, pov: built.pov,
  }).returning({ id: periodicReports.id });
  return row.id;
}

export async function listEditions(projectId: number, limit = 40, filters?: AgilitasScope | null): Promise<PeriodicReport[]> {
  const db = await getDb();
  const rows = await db.select().from(periodicReports)
    .where(and(eq(periodicReports.projectId, projectId),
      filters ? sql`${periodicReports.periodStart} <= ${filters.end} and ${periodicReports.periodEnd} >= ${filters.start}` : undefined,
      filters?.source ? sql`${periodicReports.provenance}->>'agilitasSource' = ${filters.source}` : undefined))
    .orderBy(desc(periodicReports.createdAt)).limit(limit);
  return rows.map((r) => ({
    ...r, cadence: r.cadence as Cadence,
    pages: (r.pages ?? []) as ReportPage[],
    provenance: r.provenance as Provenance,
    pov: (r.pov ?? null) as PointOfView | null,
  }));
}

export async function getEdition(id: number, projectId: number): Promise<PeriodicReport | null> {
  const db = await getDb();
  const [r] = await db.select().from(periodicReports)
    .where(and(eq(periodicReports.id, id), eq(periodicReports.projectId, projectId)));
  return r ? {
    ...r, cadence: r.cadence as Cadence,
    pages: (r.pages ?? []) as ReportPage[],
    provenance: r.provenance as Provenance,
    pov: (r.pov ?? null) as PointOfView | null,
  } : null;
}

export async function deleteEdition(id: number, projectId: number): Promise<void> {
  const db = await getDb();
  await db.delete(periodicReports)
    .where(and(eq(periodicReports.id, id), eq(periodicReports.projectId, projectId)));
}

/** L'ultima edizione di una cadenza, per sapere se ne va prodotta un'altra. */
export async function lastEdition(projectId: number, cadence: Cadence): Promise<Date | null> {
  const db = await getDb();
  const [r] = await db.select({ at: periodicReports.createdAt }).from(periodicReports)
    .where(and(eq(periodicReports.projectId, projectId), eq(periodicReports.cadence, cadence)))
    .orderBy(desc(periodicReports.createdAt)).limit(1);
  return r?.at ?? null;
}

// --- Cadenze attive e ciclo automatico --------------------------------------
//
// Quali cadenze siano accese è una preferenza del progetto, non uno schema:
// vive in `meta`, dove stanno già le altre impostazioni, invece che in una
// tabella che avrebbe una riga sola per cadenza.

const scheduleKey = (projectId: number) => `periodic:${projectId}`;

export async function getSchedule(projectId: number): Promise<Cadence[]> {
  const raw = await getMeta<unknown>(scheduleKey(projectId));
  return Array.isArray(raw) ? raw.filter(isCadence) : [];
}

export async function setSchedule(projectId: number, cadences: unknown[]): Promise<Cadence[]> {
  const clean = [...new Set(cadences.filter(isCadence))];
  await setMeta(scheduleKey(projectId), clean);
  return clean;
}

/**
 * Produce le edizioni scadute di tutti i progetti. Chiamata dal cron.
 *
 * "Scaduta" è misurata sull'ULTIMA edizione prodotta, non sul calendario: se
 * il cron salta un giorno il numero esce comunque, e se è già uscito stamattina
 * non ne esce un secondo. Gli errori di un progetto non fermano gli altri —
 * una chiave AI mancante su un progetto non deve azzerare il giro di tutti.
 */
export async function runDueEditions(): Promise<{ generated: number; failed: number; skipped: number }> {
  const db = await getDb();
  const all = await db.select().from(projects);
  let generated = 0, failed = 0, skipped = 0;

  for (const project of all) {
    const active = await getSchedule(project.id);
    for (const cadence of active) {
      const spec = CADENCE.get(cadence)!;
      const last = await lastEdition(project.id, cadence);
      // Tolleranza di mezza giornata: un cron che parte con qualche ora di
      // ritardo non deve far slittare l'edizione al giorno dopo.
      if (last && Date.now() - last.getTime() < (spec.days * 86400_000) - 43_200_000) { skipped++; continue; }
      try {
        const built = await buildPeriodicReport(project, cadence);
        await saveEdition(project.id, cadence, built);
        generated++;
      } catch (e) {
        console.error(`[periodic] ${project.name} / ${cadence} fallito:`, e);
        failed++;
      }
    }
  }
  return { generated, failed, skipped };
}
