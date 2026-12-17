import { getAgilitasScope } from '@/lib/agilitas-scope-server';
import { loadProjectCoverage } from '@/lib/one8-coverage';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { studioCharts } from '@/lib/db/schema';
import { sourceLabel } from '@/lib/source-label';
import { countryName } from '@/lib/country-codes';
import { PALETTES, type PaletteId } from '@/lib/entity-colors';
import type { StudioRendered } from '@/lib/report-pdf';

// ---------------------------------------------------------------------------
// Studio Graph: costruire un grafico scegliendo i campi.
//
// Agilitas Brand Intelligence ha due tipi di dato con forme diverse — le MENTION (righe con un testo
// e delle metriche) e le MISURE (serie chi/che cosa/quando/quanto). Qui
// vengono presentate come un unico catalogo di campi, divisi in DIMENSIONI
// (come tagliare) e MISURE (che cosa contare), così la scelta si fa nel
// linguaggio della domanda e non in quello delle tabelle.
//
// Nessun campo arriva dal client come frammento di SQL: si sceglie da un
// elenco chiuso, e il server traduce l'id in espressione. È l'unica difesa
// seria contro un'iniezione, e vale anche a proteggere l'utente da sé stesso.
// ---------------------------------------------------------------------------

export type StudioSource = 'mentions' | 'metrics';

export type ChartKind = 'line' | 'area' | 'bar' | 'hbar' | 'scatter' | 'bubble' | 'pie' | 'map';

export type Aggregation = 'count' | 'sum' | 'avg' | 'max' | 'min' | 'last';

export type Field = {
  id: string;
  label: string;
  /** dimension = come tagliare · measure = che cosa contare */
  role: 'dimension' | 'measure';
  /** Note per l'utente: cosa contiene, quando ha senso usarlo. */
  hint?: string;
  /** Quanti valori distinti: una dimensione con 3.000 valori non è leggibile. */
  distinct?: number;
};

export type StudioSpec = {
  source: StudioSource;
  chart: ChartKind;
  /** Asse X: la dimensione lungo cui si dispone il grafico. */
  x: string;
  /** Asse Y: la misura, con la sua aggregazione. */
  y: string;
  yAgg: Aggregation;
  /** Asse Z: una seconda dimensione (serie/colore) o una seconda misura (dimensione della bolla). */
  z?: string;
  zAgg?: Aggregation;
  days: number;
  limit: number;
  palette: string;
};

export type StudioResult = {
  /** Righe già pronte per il grafico: x, valore, e la serie di appartenenza. */
  rows: {
    x: string; y: number; z?: string; size?: number;
    /** Codice del paese (ISO alpha-2), quando l'asse X è geografico: è la
     *  chiave con cui la mappa trova il confine da colorare. */
    code?: string;
  }[];
  /** I nomi delle serie, nell'ordine in cui prendono i colori. */
  series: string[];
  xLabel: string;
  yLabel: string;
  zLabel?: string;
  total: number;
  /**
   * Le righe che l'asse X non sa collocare — su una mappa, le mention di cui
   * non si conosce il paese — e da dove vengono.
   *
   * Sparivano in silenzio. Ma il paese non è un dato che manca per sbaglio:
   * manca perché le piattaforme social non dicono da dove scrive chi pubblica.
   * Dirlo con i nomi delle fonti è l'unico modo perché una mappa quasi vuota
   * si capisca invece di sembrare rotta.
   */
  unplaced?: { n: number; sources: { source: string; n: number }[] };
  /** Avvertenze oneste sulla combinazione scelta. */
  warnings: string[];
};

// --- Il catalogo -----------------------------------------------------------

const MENTION_DIMENSIONS: Field[] = [
  { id: 'day', label: 'Day', role: 'dimension', hint: 'Publication date' },
  { id: 'week', label: 'Week', role: 'dimension', hint: 'Group by week' },
  { id: 'month', label: 'Month', role: 'dimension', hint: 'Group by month' },
  { id: 'hour', label: 'Hour of day', role: 'dimension', hint: 'Hour of publication, from 0 to 23' },
  { id: 'weekday', label: 'Day of week', role: 'dimension', hint: 'Monday through Sunday' },
  { id: 'source', label: 'Source', role: 'dimension', hint: 'The platform or publisher' },
  { id: 'author', label: 'Author', role: 'dimension' },
  { id: 'community', label: 'Community', role: 'dimension' },
  { id: 'language', label: 'Language', role: 'dimension' },
  { id: 'sentiment', label: 'Sentiment', role: 'dimension', hint: 'Positive, neutral or negative' },
  { id: 'emotion', label: 'Emotion', role: 'dimension' },
  { id: 'kind', label: 'Type', role: 'dimension', hint: 'Article or post' },
  {
    id: 'country', label: 'Country', role: 'dimension',
    hint: 'Country reported by the source or inferred from a national domain. Audience location is a separate measure.',
  },
];

const MENTION_MEASURES: Field[] = [
  { id: 'count', label: 'Content count', role: 'measure', hint: 'Number of records' },
  { id: 'engagement_score', label: 'Engagement', role: 'measure', hint: 'Likes + 2×comments + 3×shares + views/200' },
  { id: 'reach', label: 'Reach', role: 'measure' },
  { id: 'likes', label: 'Likes', role: 'measure' },
  { id: 'comments', label: 'Comments', role: 'measure' },
  { id: 'shares', label: 'Shares', role: 'measure' },
  { id: 'views', label: 'Views', role: 'measure' },
  { id: 'sentiment_score', label: 'Sentiment score', role: 'measure', hint: 'Average score from -1 to +1' },
];

const METRIC_DIMENSIONS: Field[] = [
  { id: 'day', label: 'Day', role: 'dimension' },
  { id: 'month', label: 'Month', role: 'dimension' },
  { id: 'entity', label: 'Entity', role: 'dimension', hint: 'A channel, person or brand' },
  { id: 'metric', label: 'Metric', role: 'dimension', hint: 'Followers, impressions, engagement and more' },
];

const METRIC_MEASURES: Field[] = [
  { id: 'value', label: 'Value', role: 'measure', hint: 'The measurement value' },
  { id: 'count', label: 'Observation count', role: 'measure' },
];

/**
 * Il catalogo REALE del progetto: alle dimensioni fisse si aggiungono i campi
 * conservati dagli Excel (pillar, campagna, area semantica) e le dimensioni
 * delle misure. Offrire un campo che il progetto non ha significa costruire un
 * grafico vuoto e non capire perché.
 */
export async function studioFields(projectId: number, source: StudioSource): Promise<Field[]> {
  const db = await getDb();

  if (source === 'metrics') {
    const dims = await db.execute(sql`
      select distinct jsonb_object_keys(dims) as k from metric_points where project_id = ${projectId}
    `);
    const extra: Field[] = (dims.rows as { k: string }[])
      .filter((r) => r.k)
      .map((r) => ({ id: `dim:${r.k}`, label: r.k, role: 'dimension' as const, hint: 'Dimension from the imported sheet' }));
    return [...METRIC_DIMENSIONS, ...extra, ...METRIC_MEASURES];
  }

  const { where: scope } = await loadProjectCoverage(projectId);
  const custom = await db.execute(sql`
    select distinct jsonb_object_keys(custom) as k from mentions
    where ${scope} and custom is not null
  `);
  const extra: Field[] = (custom.rows as { k: string }[])
    .filter((r) => r.k)
    .map((r) => ({ id: `custom:${r.k}`, label: r.k, role: 'dimension' as const, hint: 'Field from the imported file' }));

  return [...MENTION_DIMENSIONS, ...extra, ...MENTION_MEASURES];
}

// --- Dalla scelta all'SQL --------------------------------------------------

/** L'espressione di una DIMENSIONE. Solo id noti: niente SQL dal client. */
function dimExpr(source: StudioSource, id: string) {
  if (id.startsWith('custom:')) return sql`custom ->> ${id.slice(7)}`;
  if (id.startsWith('dim:')) return sql`dims ->> ${id.slice(4)}`;
  const dateCol = source === 'mentions' ? sql`published_at` : sql`date`;
  switch (id) {
    case 'day': return sql`to_char(${dateCol}, 'YYYY-MM-DD')`;
    case 'week': return sql`to_char(date_trunc('week', ${dateCol}), 'YYYY-MM-DD')`;
    case 'month': return sql`to_char(date_trunc('month', ${dateCol}), 'YYYY-MM')`;
    case 'hour': return sql`lpad(extract(hour from ${dateCol})::text, 2, '0')`;
    case 'weekday': return sql`trim(to_char(${dateCol}, 'Day'))`;
    case 'source': return sql`source`;
    case 'author': return sql`author`;
    case 'community': return sql`community`;
    case 'language': return sql`language`;
    case 'sentiment': return sql`sentiment`;
    case 'emotion': return sql`emotion`;
    case 'kind': return sql`kind`;
    case 'country': return sql`country`;
    case 'entity': return sql`entity`;
    case 'metric': return sql`metric`;
    default: return null;
  }
}

/** L'espressione di una MISURA, già aggregata. */
function measureExpr(source: StudioSource, id: string, agg: Aggregation) {
  if (id === 'count') return sql`count(*)::float`;
  const col = source === 'metrics'
    ? (id === 'value' ? sql`value` : null)
    : id === 'engagement_score' ? sql`engagement_score`
      : id === 'reach' ? sql`reach::float`
        : id === 'sentiment_score' ? sql`sentiment_score`
          : ['likes', 'comments', 'shares', 'views'].includes(id)
            ? sql`(engagement ->> ${id})::float`
            : null;
  if (!col) return null;
  switch (agg) {
    case 'avg': return sql`avg(${col})`;
    case 'max': return sql`max(${col})`;
    case 'min': return sql`min(${col})`;
    case 'last': return sql`(array_agg(${col} order by ${source === 'mentions' ? sql`published_at` : sql`date`} desc))[1]`;
    default: return sql`sum(${col})`;
  }
}

// Le etichette dipendono dalla SORGENTE: `count` sui contenuti è "Numero di
// contenuti", sulle misure è "Numero di rilevazioni". Con una mappa sola la
// seconda schiacciava la prima, e il titolo del grafico contraddiceva il
// campo appena scelto.
const LABELS: Record<StudioSource, Map<string, string>> = {
  mentions: new Map([...MENTION_DIMENSIONS, ...MENTION_MEASURES].map((f) => [f.id, f.label])),
  metrics: new Map([...METRIC_DIMENSIONS, ...METRIC_MEASURES].map((f) => [f.id, f.label])),
};

export function fieldLabel(source: StudioSource, id: string): string {
  if (id.startsWith('custom:')) return id.slice(7);
  if (id.startsWith('dim:')) return id.slice(4);
  return LABELS[source].get(id) ?? id;
}

/**
 * Avvertenze oneste sulla combinazione scelta.
 *
 * Non si impedisce niente — a volte una scelta insolita è quella giusta — ma
 * non si lascia nemmeno costruire in silenzio un grafico che mente.
 */
export function specWarnings(spec: StudioSpec, result: { series: string[]; rows: unknown[] }): string[] {
  const w: string[] = [];
  const isRate = /(rate|%|perc|medi|avg|average|score|punteggio)/i.test(fieldLabel(spec.source, spec.y));

  if (isRate && spec.yAgg === 'sum') {
    w.push(`"${fieldLabel(spec.source, spec.y)}" appears to be a rate or average. Use Average to combine its values.`);
  }
  if (spec.chart === 'pie' && result.rows.length > 4) {
    w.push(`A pie chart with ${result.rows.length} slices is hard to compare. Use horizontal bars.`);
  }
  if ((spec.chart === 'line' || spec.chart === 'area') && !/(day|week|month|hour)/.test(spec.x)) {
    w.push(`A line or area chart implies a continuous axis. Use bars to compare categories of "${fieldLabel(spec.source, spec.x)}".`);
  }
  if (spec.chart === 'map' && spec.x !== 'country') {
    w.push('Use Country on the X axis to draw a map.');
  }
  if (spec.chart === 'map' && /(medi|avg|rate|%)/i.test(fieldLabel(spec.source, spec.y)) && spec.yAgg === 'sum') {
    w.push('Use Average to compare rates across countries.');
  }
  if (result.series.length > 8) {
    w.push(`${result.series.length} series. Smaller series are grouped under Other.`);
  }
  return w;
}

/** Esegue la specifica e restituisce righe pronte per il grafico. */
export async function runStudio(projectId: number, spec: StudioSpec): Promise<StudioResult> {
  const db = await getDb();
  const filters = await getAgilitasScope();
  const scope = spec.source === 'mentions' ? (await loadProjectCoverage(projectId)).where
    : sql`project_id = ${projectId}${filters?.source ? sql` and lower(coalesce(dims->>'source', dims->>'platform', dims->>'piattaforma', '')) = ${filters.source}` : sql``}`;
  const table = spec.source === 'mentions' ? sql`mentions` : sql`metric_points`;
  const dateCol = spec.source === 'mentions' ? sql`published_at` : sql`date`;

  const x = dimExpr(spec.source, spec.x);
  const y = measureExpr(spec.source, spec.y, spec.yAgg);
  if (!x || !y) throw new Error('Invalid fields for this data source');

  // Z può essere una seconda dimensione (una serie per colore) oppure una
  // seconda misura (la dimensione della bolla): dipende dal tipo di grafico.
  const zIsSize = spec.chart === 'bubble';
  const z = spec.z ? (zIsSize
    ? measureExpr(spec.source, spec.z, spec.zAgg ?? 'sum')
    : dimExpr(spec.source, spec.z)) : null;

  const since = filters?.from ?? new Date(Date.now() - spec.days * 86400_000).toISOString();
  const limit = Math.min(500, Math.max(1, spec.limit));

  // Il raggruppamento usa le POSIZIONI, non le espressioni: due parametri
  // distinti che portano lo stesso testo (`dims ->> $1` nella select e
  // `dims ->> $4` nel group by) per Postgres non sono la stessa cosa, e la
  // query fallisce con "column must appear in the GROUP BY clause".
  const rows = await db.execute(sql`
    select ${x} as x, ${y} as y ${z ? sql`, ${z} as z` : sql``}
    from ${table}
    where ${scope} and ${dateCol} >= ${since}::timestamptz
      ${filters ? sql`and ${dateCol} < ${filters.to}::timestamptz` : sql``}
      and ${x} is not null
    group by 1${z && !zIsSize ? sql`, 3` : sql``}
    order by ${/(day|week|month|hour)/.test(spec.x) ? sql`1 asc` : sql`2 desc`}
    limit ${limit}
  `);

  type Raw = { x: string; y: number; z?: string | number };
  const raw = (rows.rows as Raw[]).filter((r) => r.x !== null && r.y !== null);

  const out: StudioResult['rows'] = raw.map((r) => ({
    x: String(r.x),
    y: Number(r.y),
    ...(z && !zIsSize ? { z: r.z === null || r.z === undefined ? '—' : String(r.z) } : {}),
    ...(z && zIsSize ? { size: Number(r.z ?? 0) } : {}),
  }));

  const series = z && !zIsSize
    ? [...new Set(out.map((r) => r.z as string))]
    : [fieldLabel(spec.source, spec.y)];

  // Le fonti si mostrano con il loro nome leggibile, non con lo slug tecnico.
  if (spec.x === 'source') for (const r of out) r.x = sourceLabel(r.x);
  if (spec.z === 'source') for (const r of out) if (r.z) r.z = sourceLabel(r.z);

  // Il paese viaggia in due forme: il NOME per chi legge, il CODICE per la
  // mappa, che con "Italia" non saprebbe quale confine colorare.
  if (spec.x === 'country') {
    for (const r of out) { r.code = r.x.toLowerCase(); r.x = countryName(r.code); }
  }
  if (spec.z === 'country') for (const r of out) if (r.z) r.z = countryName(r.z.toLowerCase());

  const result: StudioResult = {
    rows: out,
    series: spec.z === 'source' ? [...new Set(out.map((r) => r.z as string))] : series,
    xLabel: fieldLabel(spec.source, spec.x),
    yLabel: fieldLabel(spec.source, spec.y),
    zLabel: spec.z ? fieldLabel(spec.source, spec.z) : undefined,
    total: out.reduce((s, r) => s + r.y, 0),
    warnings: [],
  };
  // Quante righe l'asse X non colloca: si conta solo dove la domanda ha senso
  // (il paese), perché è lì che il vuoto è un'informazione e non rumore.
  if (spec.x === 'country') {
    const miss = (await db.execute(sql`
      select source, count(*)::int as n from ${table}
      where ${scope} and ${dateCol} >= ${since}::timestamptz
      ${filters ? sql`and ${dateCol} < ${filters.to}::timestamptz` : sql``}
        and (country is null or country = '')
      group by 1 order by 2 desc limit 6
    `)).rows as { source: string; n: number }[];
    const n = miss.reduce((s2, r) => s2 + Number(r.n), 0);
    if (n) {
      result.unplaced = {
        n,
        sources: miss.map((r) => ({ source: sourceLabel(r.source), n: Number(r.n) })),
      };
    }
  }

  result.warnings = specWarnings(spec, result);
  return result;
}

// ---------------------------------------------------------------------------
// Studio Graph dentro il report.
//
// Il report salva l'ID del grafico, non i suoi numeri: rigenerato fra un mese
// risponde con i dati di quel mese, come ogni altra sezione. Qui i grafici
// citati da una scaletta vengono eseguiti tutti insieme, prima di disegnare.
// ---------------------------------------------------------------------------

/** Esegue i grafici di Studio Graph citati da una scaletta di report. */
export async function resolveStudioBlocks(
  projectId: number,
  ids: number[],
): Promise<Map<number, StudioRendered>> {
  const out = new Map<number, StudioRendered>();
  const unique = [...new Set(ids)].filter((n) => Number.isFinite(n) && n > 0);
  if (!unique.length) return out;

  const db = await getDb();
  const charts = await db.select().from(studioCharts)
    .where(and(eq(studioCharts.projectId, projectId), inArray(studioCharts.id, unique)));

  for (const chart of charts) {
    const spec = chart.spec as unknown as StudioSpec;
    try {
      const res = await runStudio(projectId, spec);
      const paletteId = (spec.palette in PALETTES ? spec.palette : 'categorical') as PaletteId;
      out.set(chart.id, {
        title: chart.title,
        xLabel: res.xLabel,
        yLabel: res.yLabel,
        zLabel: res.zLabel,
        days: spec.days,
        palette: PALETTES[paletteId].colors,
        rows: res.rows.map((r) => ({ x: r.x, y: r.y, z: r.z })),
      });
    } catch {
      // Un grafico rotto (un campo personalizzato sparito dopo una
      // reimportazione) non deve far fallire l'intero PDF: la pagina lo dirà.
    }
  }
  return out;
}

/**
 * Le cifre di un grafico di Studio Graph, in righe brevi.
 *
 * È l'unica cosa che il modello vede quando deve commentarlo: gli stessi
 * numeri che il lettore ha davanti, mai le righe originali. Vale qui la regola
 * di tutto il report — i numeri vengono dal database, il modello scrive solo
 * la prosa.
 */
export function studioFacts(chart: StudioRendered): string {
  if (!chart.rows.length) return '';
  const n = (v: number) => (Number.isInteger(v) ? v.toLocaleString('en-GB')
    : v.toLocaleString('en-GB', { maximumFractionDigits: 2 }));

  const total = chart.rows.reduce((s, r) => s + r.y, 0);
  const lines = [
    `chart "${chart.title}": ${chart.yLabel} by ${chart.xLabel}${chart.zLabel ? `, split by ${chart.zLabel}` : ''}`,
    `chart period: last ${chart.days} days`,
    `total: ${n(total)} over ${chart.rows.length} values`,
  ];

  const series = [...new Set(chart.rows.map((r) => r.z).filter(Boolean))] as string[];
  if (series.length > 1) {
    // Con più serie contano i pesi relativi, non le singole celle.
    for (const z of series.slice(0, 8)) {
      const sum = chart.rows.filter((r) => r.z === z).reduce((s, r) => s + r.y, 0);
      lines.push(`series "${z}": ${n(sum)} (${Math.round((sum / (total || 1)) * 100)}% of the total)`);
    }
  }

  // Le prime voci per valore, più gli estremi: bastano a scrivere un commento
  // onesto senza spedire al modello duecento righe.
  const byValue = [...chart.rows].sort((a, b) => b.y - a.y);
  for (const r of byValue.slice(0, 12)) {
    lines.push(`${r.x}${r.z ? ` · ${r.z}` : ''}: ${n(r.y)}`);
  }
  if (byValue.length > 12) {
    const last = byValue[byValue.length - 1];
    lines.push(`lowest value — ${last.x}${last.z ? ` · ${last.z}` : ''}: ${n(last.y)}`);
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Il commento al grafico, e la sua scadenza.
//
// Un commento parla di numeri precisi. Se i numeri si muovono — perché è
// arrivata una raccolta, perché un file è stato reimportato, perché è passato
// un giorno e il periodo scorre — quel testo non diventa vecchio: diventa
// falso. Per questo insieme al commento si conserva l'IMPRONTA dei dati che
// descriveva, e alla prima esecuzione in cui l'impronta non torna il commento
// viene tolto, dicendo perché.
// ---------------------------------------------------------------------------

/** Impronta stabile dei numeri di un grafico. Cambia se cambia un valore. */
export function fingerprint(spec: StudioSpec, result: StudioResult): string {
  const body = [
    spec.source, spec.chart, spec.x, spec.y, spec.yAgg, spec.z ?? '', spec.zAgg ?? '',
    String(spec.days),
    ...result.rows.map((r) => `${r.x}|${r.z ?? ''}|${Math.round(r.y * 1000) / 1000}`),
  ].join('§');
  // djb2: non serve una funzione crittografica, serve che due insiemi di
  // numeri diversi diano stringhe diverse.
  let h = 5381;
  for (let i = 0; i < body.length; i++) h = ((h * 33) ^ body.charCodeAt(i)) >>> 0;
  return `${h.toString(36)}-${result.rows.length}`;
}

export type ChartComment = {
  text: string;
  /** Quando è stato scritto. */
  at: string;
  /** I dati sono cambiati da allora: il commento non vale più. */
  stale: boolean;
};

/**
 * Il commento salvato di un grafico, se ancora valido.
 *
 * Quando non lo è lo cancella dall'archivio: lasciarlo lì "solo segnato come
 * scaduto" significa che prima o poi qualcuno lo legge.
 */
export async function chartComment(
  chartId: number, projectId: number, current: string,
): Promise<ChartComment | null> {
  const db = await getDb();
  const [row] = await db.select().from(studioCharts)
    .where(and(eq(studioCharts.id, chartId), eq(studioCharts.projectId, projectId)));
  if (!row?.comment || !row.commentAt) return null;

  if (row.commentFor !== current) {
    await db.update(studioCharts)
      .set({ comment: null, commentAt: null, commentFor: null })
      .where(eq(studioCharts.id, chartId));
    return { text: row.comment, at: row.commentAt.toISOString(), stale: true };
  }
  return { text: row.comment, at: row.commentAt.toISOString(), stale: false };
}

export async function saveChartComment(
  chartId: number, projectId: number, text: string, forData: string,
): Promise<string> {
  const db = await getDb();
  const at = new Date();
  // Testo vuoto significa "togli": si svuota tutto, non si lascia una data
  // senza un commento a cui appartenga.
  const empty = !text.trim();
  await db.update(studioCharts)
    .set(empty
      ? { comment: null, commentAt: null, commentFor: null }
      : { comment: text, commentAt: at, commentFor: forData })
    .where(and(eq(studioCharts.id, chartId), eq(studioCharts.projectId, projectId)));
  return at.toISOString();
}
