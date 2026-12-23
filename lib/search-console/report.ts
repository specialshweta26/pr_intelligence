import { and, asc, eq, gte, lte, sql } from 'drizzle-orm';
import { agilitasParams, type AgilitasScope } from '@/lib/agilitas-scope';
import { getDb } from '@/lib/db';
import { searchDays, searchProperties, searchTermDays, searchTermPages, searchTerms } from '@/lib/db/schema';
import type { Intent, Kind, Segment } from './classify';
import { complains } from './classify';
import { shiftDay, type Property } from './collect';

export type Figures = { clicks: number; impressions: number; position: number | null };
export type Compared = { now: Figures; before: Figures };
export type QueryRow = Compared & { id: number; query: string; kind: Kind; segment: Segment; intent: Intent; product: string | null };
/** `start` to `end` are the days shown. Growth is shown only when `compared`: the same number of days before was read too. */
export type Window = { start: string; end: string; days: number; previousStart: string; previousEnd: string; compared: boolean; preliminary: boolean; unread: number };

export const none = (): Figures => ({ clicks: 0, impressions: 0, position: null });
/** Clicks and impressions add up; positions are averaged by impressions, as Google does. */
export function add(rows: Figures[]): Figures {
  const [clicks, impressions] = [rows.reduce((all, row) => all + row.clicks, 0), rows.reduce((all, row) => all + row.impressions, 0)];
  return { clicks, impressions, position: impressions ? rows.reduce((all, row) => all + (row.position ?? 0) * row.impressions, 0) / impressions : null };
}
export const ctr = ({ clicks, impressions }: Figures) => impressions ? clicks / impressions : null;
export const growth = (now: number, before: number) => before ? (now - before) / before : null;
export const addCompared = (rows: Compared[]): Compared => ({ now: add(rows.map(({ now }) => now)), before: add(rows.map(({ before }) => before)) });

export async function propertyOf(projectId: number): Promise<Property | null> {
  const [row] = await (await getDb()).select().from(searchProperties).where(eq(searchProperties.projectId, projectId));
  return row ?? null;
}

const dayCount = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;

/**
 * The days to report. Google is two or three days behind and keeps correcting the newest days, so a period ends on its last
 * complete day. A period with only newer days, such as yesterday, shows those as preliminary and compares nothing.
 */
export function windowOf(property: Pick<Property, 'days' | 'finalDay' | 'firstDay'>, scope: Pick<AgilitasScope, 'start' | 'end'>): Window | null {
  const read = Object.keys(property.days).filter((day) => day >= scope.start && day <= scope.end).toSorted();
  const complete = read.filter((day) => property.finalDay && day <= property.finalDay);
  const used = complete.length ? complete : read;
  if (!used.length) return null;
  const start = property.firstDay && property.firstDay > scope.start ? property.firstDay : scope.start;
  const end = used.at(-1)!;
  const days = dayCount(start, end);
  const [previousStart, previousEnd] = [shiftDay(start, -days), shiftDay(start, -1)];
  const earlier = Object.keys(property.days).filter((day) => day >= previousStart && day <= previousEnd).length;
  const unread = days - used.length;
  return { start, end, days, previousStart, previousEnd, preliminary: !complete.length, unread, compared: complete.length > 0 && earlier >= days * 0.9 && unread <= days * 0.1 };
}

type Raw = { [key in 'c' | 'i' | 'p' | 'bc' | 'bi' | 'bp']: number | null };
const compared = (row: Raw): Compared => ({
  now: { clicks: Number(row.c ?? 0), impressions: Number(row.i ?? 0), position: row.i ? Number(row.p) / Number(row.i) : null },
  before: { clicks: Number(row.bc ?? 0), impressions: Number(row.bi ?? 0), position: row.bi ? Number(row.bp) / Number(row.bi) : null },
});
/** The sums of both periods in one read. An earlier period that was not read whole is left out. */
function sums(table: typeof searchDays | typeof searchTermDays | typeof searchTermPages, { start }: Window) {
  const [now, before] = [sql`${table.day} >= ${start}`, sql`${table.day} < ${start}`];
  return {
    c: sql<number>`sum(${table.clicks}) filter (where ${now})`, i: sql<number>`sum(${table.impressions}) filter (where ${now})`, p: sql<number>`sum(${table.position} * ${table.impressions}) filter (where ${now})`,
    bc: sql<number>`sum(${table.clicks}) filter (where ${before})`, bi: sql<number>`sum(${table.impressions}) filter (where ${before})`, bp: sql<number>`sum(${table.position} * ${table.impressions}) filter (where ${before})`,
  };
}
const from = (window: Window) => window.compared ? window.previousStart : window.start;

/** Totals split one way. `total` has one row with an empty key. */
export async function split(projectId: number, dimension: 'total' | 'device' | 'country' | 'brand' | 'page', window: Window): Promise<(Compared & { key: string })[]> {
  const rows = await (await getDb()).select({ key: searchDays.key, ...sums(searchDays, window) }).from(searchDays)
    .where(and(eq(searchDays.projectId, projectId), eq(searchDays.dimension, dimension), gte(searchDays.day, from(window)), lte(searchDays.day, window.end))).groupBy(searchDays.key);
  return rows.map((row) => ({ key: row.key, ...compared(row) })).toSorted((a, b) => b.now.clicks - a.now.clicks || b.now.impressions - a.now.impressions);
}

/** Every named search of the period, and of the one before. Google leaves out rare searches, so these add up to less than the total. */
export async function queryRows(projectId: number, window: Window): Promise<QueryRow[]> {
  const rows = await (await getDb()).select({ id: searchTerms.id, query: searchTerms.query, kind: searchTerms.kind, segment: searchTerms.segment, intent: searchTerms.intent, product: searchTerms.product, ...sums(searchTermDays, window) })
    .from(searchTermDays).innerJoin(searchTerms, eq(searchTerms.id, searchTermDays.termId))
    .where(and(eq(searchTermDays.projectId, projectId), gte(searchTermDays.day, from(window)), lte(searchTermDays.day, window.end))).groupBy(searchTerms.id);
  return rows.map(({ id, query, kind, segment, intent, product, ...row }) => ({ id, query, kind: kind as Kind, segment: segment as Segment, intent: intent as Intent, product, ...compared(row) }))
    .toSorted((a, b) => b.now.impressions - a.now.impressions || a.query.localeCompare(b.query));
}

export type DayRow = Figures & { day: string; key: string };
/** Figures per day for each kind of search, or for one search. */
export async function dailyQueries(projectId: number, first: string, last: string, termId?: number): Promise<DayRow[]> {
  const key = termId ? sql<string>`''` : searchTerms.kind;
  const rows = await (await getDb()).select({ day: searchTermDays.day, key, clicks: sql<number>`sum(${searchTermDays.clicks})`, impressions: sql<number>`sum(${searchTermDays.impressions})`,
    position: sql<number>`sum(${searchTermDays.position} * ${searchTermDays.impressions}) / nullif(sum(${searchTermDays.impressions}), 0)` })
    .from(searchTermDays).innerJoin(searchTerms, eq(searchTerms.id, searchTermDays.termId))
    .where(and(eq(searchTermDays.projectId, projectId), gte(searchTermDays.day, first), lte(searchTermDays.day, last), termId ? eq(searchTermDays.termId, termId) : undefined))
    .groupBy(...termId ? [searchTermDays.day] : [searchTermDays.day, searchTerms.kind]).orderBy(asc(searchTermDays.day));
  return rows.map((row) => ({ ...row, clicks: Number(row.clicks), impressions: Number(row.impressions), position: row.position === null ? null : Number(row.position) }));
}

/** Searches with a name in them, per day. */
export async function dailyNamed(projectId: number, name: string, first: string, last: string): Promise<{ day: string; clicks: number; impressions: number }[]> {
  const rows = await (await getDb()).select({ day: searchTermDays.day, clicks: sql<number>`sum(${searchTermDays.clicks})`, impressions: sql<number>`sum(${searchTermDays.impressions})` })
    .from(searchTermDays).innerJoin(searchTerms, eq(searchTerms.id, searchTermDays.termId))
    .where(and(eq(searchTermDays.projectId, projectId), gte(searchTermDays.day, first), lte(searchTermDays.day, last), sql`strpos(lower(${searchTerms.query}), ${name.toLowerCase()}) > 0`)).groupBy(searchTermDays.day);
  return rows.map(({ day, clicks, impressions }) => ({ day, clicks: Number(clicks), impressions: Number(impressions) }));
}

export type Pair = Compared & { termId: number; query: string; kind: Kind; page: string };
/** Which pages searches found: for one search, one page, or all of them. */
export async function pairs(projectId: number, window: Window, only: { termId?: number; page?: string } = {}): Promise<Pair[]> {
  const rows = await (await getDb()).select({ termId: searchTermPages.termId, query: searchTerms.query, kind: searchTerms.kind, page: searchTermPages.page, ...sums(searchTermPages, window) })
    .from(searchTermPages).innerJoin(searchTerms, eq(searchTerms.id, searchTermPages.termId))
    .where(and(eq(searchTermPages.projectId, projectId), gte(searchTermPages.day, from(window)), lte(searchTermPages.day, window.end),
      only.termId ? eq(searchTermPages.termId, only.termId) : undefined, only.page ? eq(searchTermPages.page, only.page) : undefined))
    .groupBy(searchTermPages.termId, searchTerms.query, searchTerms.kind, searchTermPages.page);
  return rows.map(({ termId, query, kind, page, ...row }) => ({ termId, query, kind: kind as Kind, page, ...compared(row) })).toSorted((a, b) => b.now.impressions - a.now.impressions);
}

/** What a search can be listed for. Each one is a rule, stated in `FINDS`. */
export const FINDS = {
  rising: ['Rising', 'at least 50% more impressions than the period before'], fresh: ['Newly seen', 'no impressions in the period before'], falling: ['Falling', 'at least 30% fewer impressions than the period before'],
  weaker: ['Falling because of ranking', 'at least 30% fewer impressions, and a position at least 1 worse'], quieter: ['Falling with a steady ranking', 'at least 30% fewer impressions, with the position within 1'],
  clicks: ['Seen but not clicked', 'on the first page, with less than half the click rate your own searches get at that position'], near: ['Close to the top', 'not branded, average position 4 to 15'],
  gap: ['No strong page', 'not branded, average position beyond 15'], complaints: ['Trust and complaints', 'words such as fake, complaint, scam, refund or legit'], overlap: ['Pages competing', 'not branded, with two or more pages each taking at least 20% of the impressions'],
} as const satisfies Record<string, [string, string]>;
export type Find = keyof typeof FINDS;

/** A search needs this many impressions before a rule says anything about it. */
export const floorOf = (rows: QueryRow[]) => Math.max(50, Math.round(rows.reduce((all, { now }) => all + now.impressions, 0) * 0.0002));

/** The click rate this site gets at each position, apart for branded searches, which are clicked far more. */
function usualRate(rows: QueryRow[]) {
  const groups = new Map<string, Figures[]>();
  const key = (row: QueryRow) => `${row.kind === 'brand'}:${Math.round(row.now.position ?? 0)}`;
  for (const row of rows) groups.set(key(row), [...groups.get(key(row)) ?? [], row.now]);
  const rates = new Map([...groups].map(([name, list]) => [name, ctr(add(list)) ?? 0]));
  return (row: QueryRow) => rates.get(key(row)) ?? 0;
}

/** The searches behind each finding, most important first. */
export function findRows(rows: QueryRow[], window: Window, pages: Pair[] = []): Record<Find, QueryRow[]> {
  const least = floorOf(rows);
  const seen = rows.filter(({ kind, now }) => kind !== 'unrelated' && now.impressions >= least);
  const earlier = window.compared ? rows.filter(({ kind }) => kind !== 'unrelated') : [];
  const usual = usualRate(rows);
  const missed = (row: QueryRow) => (usual(row) - (ctr(row.now) ?? 0)) * row.now.impressions;
  const falling = earlier.filter(({ now, before }) => before.impressions >= least && now.impressions <= before.impressions * 0.7).toSorted((a, b) => (b.before.impressions - b.now.impressions) - (a.before.impressions - a.now.impressions));
  // A search that vanished has no position any more, so nobody can say whether the ranking or the demand went.
  const worse = ({ now, before }: QueryRow) => now.position === null || before.position === null ? null : now.position - before.position;
  const byTerm = new Map<number, Pair[]>();
  for (const pair of pages) if (pair.kind !== 'brand' && pair.now.impressions) byTerm.set(pair.termId, [...byTerm.get(pair.termId) ?? [], pair]);
  const competing = new Set([...byTerm].filter(([, list]) => { const all = add(list.map(({ now }) => now)).impressions; return list.filter(({ now }) => now.impressions >= all * 0.2).length > 1; }).map(([id]) => id));
  return {
    rising: earlier.filter(({ now, before }) => now.impressions >= least && before.impressions > 0 && now.impressions >= before.impressions * 1.5).toSorted((a, b) => (b.now.impressions - b.before.impressions) - (a.now.impressions - a.before.impressions)),
    fresh: earlier.filter(({ now, before }) => now.impressions >= least && !before.impressions), falling,
    weaker: falling.filter((row) => (worse(row) ?? 0) >= 1), quieter: falling.filter((row) => (worse(row) ?? 1) < 1),
    clicks: seen.filter((row) => (row.now.position ?? 99) <= 10 && (ctr(row.now) ?? 0) < usual(row) / 2 && missed(row) >= 5).toSorted((a, b) => missed(b) - missed(a)),
    near: seen.filter(({ kind, now }) => kind !== 'brand' && now.position! >= 4 && now.position! <= 15), gap: seen.filter(({ kind, now }) => kind !== 'brand' && now.position! > 15),
    complaints: rows.filter(({ query, now, kind }) => now.impressions && kind !== 'unrelated' && complains(query)), overlap: seen.filter(({ id }) => competing.has(id)),
  };
}

/** A link that keeps the brand and dates. */
export function searchLink(path: string, projectId: number, scope: AgilitasScope, more: Record<string, string | undefined> = {}) {
  const params = agilitasParams({ ...scope, brand: projectId });
  for (const [key, value] of Object.entries(more)) if (value) params.set(key, value);
  return `${path}?${params}`;
}
