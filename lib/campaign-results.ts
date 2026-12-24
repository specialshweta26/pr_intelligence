import { AttributionError, connectedBrands, inTime, readAttribution } from '@/lib/attribution';
import { changeOf, fixedScope, type Days, type Focus, type resultDays } from '@/lib/campaign-planner';
import type { getProjects } from '@/lib/data';
import { scopedContext } from '@/lib/intelligence-context';
import { baselines, getBrandPulse, namedCounts } from '@/lib/intelligence-query';
import { intelligenceHref } from '@/lib/intelligence-scope';
import { adsReport } from '@/lib/instagram-ads';
import { netSentiment, rank, tally } from '@/lib/portfolio';
import { dailyNamed, dailyQueries, propertyOf } from '@/lib/search-console/report';
import { themeLabel } from '@/lib/themes';

type Project = Awaited<ReturnType<typeof getProjects>>[number];
export type Span = NonNullable<ReturnType<typeof resultDays>>;
/** Measures a campaign can have a target for. */
export const MEASURES = { news: 'News articles', placements: 'Confirmed placements', posts: 'Social posts', net: 'Net sentiment', impressions: 'Branded search impressions', clicks: 'Branded search clicks', orders: 'Orders', customers: 'New customers' } as const;
export type Measure = keyof typeof MEASURES;
export type Cell = { value: number | null; href?: string };
/** One measure over the three spans. `after` is missing until it can be counted; `change` is null when a comparison would mislead. */
export type ResultRow = { key?: Measure; label: string; before: Cell; during: Cell; after: Cell | null; change: string | null; afterChange: string | null; note?: string };

const row = (label: string, before: Cell, during: Cell, after: Cell | null, compared = true, note?: string): ResultRow => ({
  label, before, during, after, note, change: compared ? changeOf(during.value, before.value) : null, afterChange: compared && after ? changeOf(after.value, before.value) : null,
});

const indianDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' });
/** The articles the team confirmed as this campaign's own. Without any logged outreach there is no figure, rather than a zero. */
export function placementResults({ pitches, placements }: { pitches: unknown[]; placements: { publishedAt: Date }[] }, span: Span, href: string): ResultRow {
  const known = pitches.length + placements.length > 0;
  const cell = ({ start, end }: Days): Cell => ({ value: known ? placements.filter(({ publishedAt }) => { const day = indianDay.format(publishedAt); return day >= start && day <= end; }).length : null, href });
  // No change: these are counted for one campaign, so the days before it are not a level to compare with.
  return { key: 'placements', label: 'Confirmed placements', before: cell(span.before), during: cell(span.during), after: span.after && cell(span.after), change: null, afterChange: null };
}

/** What was published and said in each span. Comments are left out for anyone who may not read them. */
export async function coverageResults(project: Project, market: string | null, focus: Focus, span: Span, mayReadAudience: boolean): Promise<ResultRow[]> {
  const read = async (days: Days) => {
    const context = await scopedContext(project, fixedScope({ brand: project.id, market: market ?? undefined }, days.start, days.end), mayReadAudience);
    const [pulse, compared] = await Promise.all([getBrandPulse(context), baselines(context)]);
    const sides = pulse.filter(({ section }) => section === 'side');
    return { compared, side: (kind: string) => tally(sides.filter((entry) => entry.kind === kind)), all: tally(sides), theme: rank(pulse.filter(({ section, label }) => section === 'theme' && label === focus.theme)).at(0),
      href: (filters: Record<string, string>) => intelligenceHref('/intelligence/evidence', context.scope, filters) };
  };
  const [before, during, after] = await Promise.all([read(span.before), read(span.during), span.after && read(span.after)]);
  type Reading = Awaited<ReturnType<typeof read>>;
  const make = (label: string, cell: (reading: Reading) => Cell, compared = during.compared.base) => row(label, cell(before), cell(during), after && cell(after), compared, compared ? undefined : 'the days before the campaign were not fully collected, so no change is shown.');
  const side = (kind: string) => (reading: Reading): Cell => ({ value: reading.side(kind).items, href: reading.href({ kind }) });
  const net = make('Net sentiment (−100 to +100)', (reading) => { const value = netSentiment(reading.all); return { value: value === null ? null : Math.round(value), href: reading.href({}) }; });
  // Points, not a percentage: a score can be zero or below.
  const points = (now: Cell | null) => net.change === null || now?.value == null || net.before.value === null ? null : `${now.value - net.before.value >= 0 ? '+' : ''}${now.value - net.before.value} points`;
  return [
    ...focus.theme ? [
      make(`Items about ${themeLabel(focus.theme)}`, (reading) => ({ value: reading.theme?.items ?? 0, href: reading.href({ theme: focus.theme! }) })),
      make(`Negative items about ${themeLabel(focus.theme)}`, (reading) => ({ value: reading.theme?.negative ?? 0, href: reading.href({ theme: focus.theme!, sentiment: 'negative' }) })),
    ] : [],
    { ...make('News articles', side('article')), key: 'news' as const }, { ...make('Social posts', side('post')), key: 'posts' as const }, make('YouTube videos', side('video'), during.compared.video),
    ...mayReadAudience ? [make('Instagram comments, tags and messages', side('audience'))] : [],
    { ...net, key: 'net' as const, change: points(net.during), afterChange: points(net.after) },
  ];
}

const eachDay = ({ start, end }: Days) => Array.from({ length: Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1 }, (_, i) => new Date(Date.parse(start) + i * 86_400_000).toISOString().slice(0, 10));

/** Google searches in each span, or null without Search Console. A span is counted only when Google has finished every day of it. */
export async function searchResults(projectId: number, focus: Focus, span: Span, link: (days: Days, more: Record<string, string>) => string, product?: string): Promise<ResultRow[] | null> {
  const property = await propertyOf(projectId);
  if (!property?.readAt) return null;
  const ready = (days: Days) => eachDay(days).every((day) => day in property.days && property.finalDay !== null && day <= property.finalDay);
  const last = (span.after ?? span.during).end;
  const within = (days: Days) => ({ day }: { day: string }) => day >= days.start && day <= days.end;
  const named = product ? (await dailyNamed(projectId, product, span.before.start, last)).map((entry) => ({ ...entry, key: '', position: null })) : [];
  const [kinds, ...terms] = await Promise.all([dailyQueries(projectId, span.before.start, last), ...(focus.terms ?? []).map(({ id }) => dailyQueries(projectId, span.before.start, last, id))]);
  const make = (label: string, days: typeof kinds, key: 'impressions' | 'clicks', more: Record<string, string>) => {
    const cell = (part: Days): Cell => ready(part) ? { value: Math.round(days.filter(within(part)).reduce((all, entry) => all + entry[key], 0)), href: link(part, more) } : { value: null };
    const made = [cell(span.before), cell(span.during), span.after && cell(span.after)] as const;
    return row(label, made[0], made[1], made[2], true, made.some((entry) => entry?.value === null) ? 'a dash means Google has not finished counting those days, or they were never read.' : undefined);
  };
  const brand = kinds.filter(({ key }) => key === 'brand');
  return [
    ...product ? [make(`Times shown for searches with “${product}”`, named, 'impressions', { q: product.toLowerCase() })] : [],
    ...(focus.terms ?? []).map(({ id, query }, i) => make(`Impressions for “${query}”`, terms[i], 'impressions', { term: String(id) })),
    { ...make('Branded search impressions', brand, 'impressions', { kind: 'brand' }), key: 'impressions' as const }, { ...make('Branded search clicks', brand, 'clicks', { kind: 'brand' }), key: 'clicks' as const },
  ];
}

/** Items that carry the product's full name, or null when the name is too short or common to count. */
export async function mentionResults(project: Project, market: string | null, name: string, span: Span, mayReadAudience: boolean): Promise<ResultRow | null> {
  if (name.length < 8 || !/\s/.test(name)) return null;
  const read = async (days: Days) => {
    const context = await scopedContext(project, fixedScope({ brand: project.id, market: market ?? undefined }, days.start, days.end), mayReadAudience);
    const [rows, compared] = await Promise.all([namedCounts({ ...context, withoutDirectMessages: true }, [name]), baselines(context)]);
    return { cell: { value: rows.reduce((all, { now }) => all + now, 0), href: intelligenceHref('/intelligence/evidence', context.scope, { q: name }) }, compared: compared.base && compared.video };
  };
  const [before, during, after] = await Promise.all([read(span.before), read(span.during), span.after && read(span.after)]);
  return row(`Items that name ${name}`, before.cell, during.cell, after && after.cell, during.compared, during.compared ? undefined : 'the days before the campaign were not fully collected, so no change is shown.');
}

/** What the brand spent on Meta ads in each span, or null without an ad account. A span with a day that is not read or not over has no figure. */
export async function adResults(projectId: number, span: Span): Promise<ResultRow | null> {
  let currency = '';
  const read = async (days: Days): Promise<Cell | null> => {
    const report = await adsReport(projectId, { ...days, previousStart: days.start });
    currency = report?.currency ?? currency;
    return report && { value: report.days.length === eachDay(days).length && report.days.every((day) => day.read && !day.counting) ? Math.round(report.totals.spend) : null, href: `/insights/instagram?view=ads&rs=1&brand=${projectId}&period=custom&start=${days.start}&end=${days.end}` };
  };
  const [before, during, after] = await Promise.all([read(span.before), read(span.during), span.after && read(span.after)]);
  if (!before || !during) return null;
  return row(`Meta ad spend of the whole brand (${currency})`, before, during, after, true, [before, during, after].some((cell) => cell?.value === null) ? 'a dash means some of those days were not read from Meta.' : undefined);
}

/** Orders in each span from the CDP, a message when they cannot be read, or null when the brand has no key. */
export async function orderResults(projectId: number, span: Span, today: string): Promise<{ rows: ResultRow[]; currency: string } | { issue: string } | null> {
  if (!(projectId in await connectedBrands())) return null;
  try {
    // One after another: the CDP reads Shopify for each, and limits how often it can be asked.
    const read = async (days: Days) => (await readAttribution(projectId, days, { today })).data;
    const { before, during, after } = await inTime((async () => ({ before: await read(span.before), during: await read(span.during), after: span.after && await read(span.after) }))());
    const make = (label: string, key: 'orders' | 'newCustomers' | 'revenue') => {
      const cell = (data: typeof before, days: Days): Cell => ({ value: Math.round(data.totals[key]), href: `/attribution?rs=1&brand=${projectId}&period=custom&start=${days.start}&end=${days.end}` });
      return row(label, cell(before, span.before), cell(during, span.during), after && cell(after, span.after!));
    };
    return { currency: during.currency, rows: [{ ...make('Orders', 'orders'), key: 'orders' as const }, { ...make('New customers', 'newCustomers'), key: 'customers' as const }, make(`Order value (${during.currency})`, 'revenue')] };
  } catch (error) {
    if (error instanceof AttributionError) return { issue: error.message };
    throw error;
  }
}

/** How the campaign did against its own targets, or null for a measure without one or without a figure. */
export function against(row: ResultRow, targets: Record<string, number>) {
  const target = row.key ? targets[row.key] : undefined;
  return target === undefined ? null : { target, met: row.during.value === null ? null : row.during.value >= target };
}

const TESTS: Record<Measure, string> = {
  news: 'Send the same story to two groups of journalists, with one different first line. Keep the line that gets more replies.',
  placements: 'Pitch the same story to half of your list with a detail or sample only they get. Compare how many of each half publish.',
  posts: 'Post the same message in two formats, such as a reel and a carousel, on similar days. Keep the format people share more.',
  net: 'Answer the most common complaint first in half of your posts. Compare the comments under both halves.',
  impressions: 'Name the brand and product in the first line of half of your posts. See whether branded searches rise on those days.',
  clicks: 'Rewrite the title and description of one page Google shows most. Compare its click rate over two equal periods.',
  orders: 'Send half of the traffic to a page made for this campaign, and half to the usual product page. Compare the orders.',
  customers: 'Offer first-time buyers one clear reason to try, on one channel only. Compare new customers with the other channels.',
};
/** One test for the next campaign: the measure furthest below its target, as a share of it. A fixed rule, not a forecast. */
export function nextTest(rows: ResultRow[], targets: Record<string, number>) {
  const missed = rows.flatMap((row) => { const result = against(row, targets); return row.key && result?.met === false && result.target > 0 ? [{ key: row.key, gap: (result.target - row.during.value!) / result.target }] : []; }).toSorted((a, b) => b.gap - a.gap)[0];
  return missed ? { measure: MEASURES[missed.key], test: TESTS[missed.key] } : null;
}
