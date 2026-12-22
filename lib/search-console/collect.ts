import { and, asc, eq, inArray, lt, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { searchDays, searchProperties, searchTermDays, searchTermPages, searchTerms } from '@/lib/db/schema';
import { keyAccounts, searchAnalytics, SearchConsoleError, type Row } from './api';
import { classifier } from './classify';

export type Property = typeof searchProperties.$inferSelect;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Google keeps about 16 months. */
const HISTORY = 485;
/** Which page a search found is the largest and dearest answer, so it is read for recent days and the top rows only. */
const PAIR_DAYS = 100;
const PAIR_ROWS = 5_000;
const EVERY = 6 * HOUR;
/** Google's own branded split begins on this day. */
const NATIVE_SINCE = '2026-02-21';
const CHUNK = 14;

export const shiftDay = (day: string, by: number) => new Date(Date.parse(`${day}T00:00:00Z`) + by * DAY).toISOString().slice(0, 10);
export const pacificDay = (at: Date) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Los_Angeles' }).format(at);

const inBatches = async <T,>(rows: T[], run: (part: T[]) => Promise<unknown>) => { for (let at = 0; at < rows.length; at += 1000) await run(rows.slice(at, at + 1000)); };
const figures = ({ clicks, impressions, position }: Row) => ({ clicks, impressions, position: position ?? 0 });

/** The ids of these searches, adding the new ones with what the rules say about them. */
async function termIds(property: Property, queries: string[]) {
  const db = await getDb();
  const ids = new Map<string, number>();
  const judge = classifier(property);
  await inBatches([...new Set(queries)], async (part) => {
    await db.insert(searchTerms).values(part.map((query) => ({ projectId: property.projectId, query, ...judge(query) }))).onConflictDoNothing();
    for (const row of await db.select({ id: searchTerms.id, query: searchTerms.query }).from(searchTerms).where(and(eq(searchTerms.projectId, property.projectId), inArray(searchTerms.query, part)))) ids.set(row.query, row.id);
  });
  return ids;
}

/** Judge every saved search again after the brand's words changed. */
export async function reclassify(property: Property) {
  const db = await getDb();
  const judge = classifier(property);
  const rows = await db.select().from(searchTerms).where(eq(searchTerms.projectId, property.projectId));
  const changed = rows.map((row) => ({ ...row, ...judge(row.query) })).filter((row, i) => (['kind', 'segment', 'intent', 'product'] as const).some((key) => row[key] !== rows[i][key]));
  await inBatches(changed, (part) => db.insert(searchTerms).values(part).onConflictDoUpdate({ target: searchTerms.id,
    set: { kind: sql`excluded.kind`, segment: sql`excluded.segment`, intent: sql`excluded.intent`, product: sql`excluded.product` } }));
  return changed.length;
}

/** Read what is missing or still changing, newest day first. Every finished day is saved, so a stop or a limit loses nothing. */
export async function collectProperty(property: Property, { budgetMs = 10 * 60_000, now = new Date(), send }: { budgetMs?: number; now?: Date; send?: typeof fetch } = {}) {
  const db = await getDb();
  const { projectId, account } = property;
  const until = Date.now() + budgetMs;
  const ask = (startDate: string, endDate: string, dimensions: string[], more: { filters?: { dimension: string; operator?: string; expression: string }[]; max?: number } = {}) =>
    searchAnalytics(account, property.property, { startDate, endDate, dimensions, ...more }, send);
  const save = (set: Partial<Property>) => db.update(searchProperties).set(set).where(and(eq(searchProperties.projectId, projectId), eq(searchProperties.property, property.property)));
  const days = { ...property.days };
  let read = 0;
  try {
    const today = pacificDay(now);
    const { rows: totals, incomplete } = await ask(shiftDay(today, -HISTORY), today, ['date']);
    if (totals.length) await db.transaction(async (tx) => {
      const values = totals.map((row) => ({ projectId, day: row.keys[0], dimension: 'total', key: '', ...figures(row) }));
      await tx.delete(searchDays).where(and(eq(searchDays.projectId, projectId), eq(searchDays.dimension, 'total'), inArray(searchDays.day, values.map(({ day }) => day))));
      await tx.insert(searchDays).values(values);
    });
    const known = totals.map(({ keys }) => keys[0]).toSorted();
    const isFinal = (day: string) => !incomplete || day < incomplete;
    await save({ firstDay: property.firstDay && property.firstDay < (known[0] ?? '9') ? property.firstDay : known[0] ?? null, finalDay: known.findLast(isFinal) ?? property.finalDay });
    const needed = known.filter((day) => days[day] !== 'final').toReversed();
    for (let at = 0; at < needed.length && Date.now() < until; at += CHUNK) {
      const part = needed.slice(at, at + CHUNK);
      const [last, first] = [part[0], part.at(-1)!];
      const split: (typeof searchDays.$inferInsert)[] = [];
      for (const dimension of ['device', 'country']) for (const row of (await ask(first, last, ['date', dimension])).rows) split.push({ projectId, day: row.keys[0], dimension, key: row.keys[1].toLowerCase(), ...figures(row) });
      if (last >= NATIVE_SINCE) for (const expression of ['BRANDED', 'NON_BRANDED']) {
        // Google offers its own split only to larger sites. A refusal of this one question must not stop the rest.
        const native = await ask(first < NATIVE_SINCE ? NATIVE_SINCE : first, last, ['date'], { filters: [{ dimension: 'brandedClassification', operator: 'equals', expression }] })
          .catch((error) => { if (error instanceof SearchConsoleError && error.reason === 'request') return { rows: [] as Row[] }; throw error; });
        for (const row of native.rows) split.push({ projectId, day: row.keys[0], dimension: 'brand', key: expression, ...figures(row) });
      }
      for (const day of part) {
        if (Date.now() >= until) break;
        const queries = (await ask(day, day, ['query'])).rows;
        const pages = (await ask(day, day, ['page'])).rows;
        const pairs = day >= shiftDay(today, -PAIR_DAYS) ? (await ask(day, day, ['query', 'page'], { max: PAIR_ROWS })).rows : [];
        const ids = await termIds(property, [...queries, ...pairs].map(({ keys }) => keys[0]));
        const own = [...split.filter((row) => row.day === day), ...pages.map((row) => ({ projectId, day, dimension: 'page', key: row.keys[0], ...figures(row) }))];
        await db.transaction(async (tx) => {
          // Someone may have connected another site while this one was being read.
          const [held] = await tx.select({ property: searchProperties.property }).from(searchProperties).where(eq(searchProperties.projectId, projectId)).for('update');
          if (held?.property !== property.property) throw new SearchConsoleError('request', 'The property was changed while it was being read.');
          await tx.delete(searchDays).where(and(eq(searchDays.projectId, projectId), eq(searchDays.day, day), inArray(searchDays.dimension, ['device', 'country', 'brand', 'page'])));
          await tx.delete(searchTermDays).where(and(eq(searchTermDays.projectId, projectId), eq(searchTermDays.day, day)));
          await tx.delete(searchTermPages).where(and(eq(searchTermPages.projectId, projectId), eq(searchTermPages.day, day)));
          await inBatches(own, (rows) => tx.insert(searchDays).values(rows).onConflictDoNothing());
          await inBatches(queries, (rows) => tx.insert(searchTermDays).values(rows.map((row) => ({ projectId, day, termId: ids.get(row.keys[0])!, ...figures(row) }))));
          await inBatches(pairs, (rows) => tx.insert(searchTermPages).values(rows.map((row) => ({ projectId, day, termId: ids.get(row.keys[0])!, page: row.keys[1], ...figures(row) }))));
        });
        days[day] = isFinal(day) ? 'final' : now.toISOString();
        read += 1;
        await save({ days });
      }
    }
    await db.delete(searchTermPages).where(and(eq(searchTermPages.projectId, projectId), lt(searchTermPages.day, shiftDay(today, -PAIR_DAYS))));
    const waiting = known.filter((day) => !days[day]).length;
    await save({ readAt: now, issue: known.length ? null : 'Google has no searches for this property yet.' });
    return { read, waiting, issue: null as string | null };
  } catch (error) {
    if (!(error instanceof SearchConsoleError)) throw error;
    await save({ readAt: now, issue: `${error.reason}: ${error.message}` });
    return { read, waiting: null, issue: error.message };
  }
}

/** Due: never read, read over six hours ago, or with days still to fetch. After a refusal it waits an hour. */
export function isDue(property: Pick<Property, 'readAt' | 'issue' | 'days' | 'firstDay' | 'finalDay'>, now = new Date()) {
  if (!property.readAt) return true;
  const age = now.getTime() - property.readAt.getTime();
  if (age >= EVERY) return true;
  if (property.issue) return age >= HOUR;
  if (!property.firstDay || !property.finalDay) return false;
  // Days before the oldest one read are still to come.
  const oldest = Object.keys(property.days).toSorted()[0];
  return !oldest || oldest > property.firstDay;
}

/** One turn of the worker. */
export async function searchTick() {
  const rows = await (await getDb()).select().from(searchProperties).where(eq(searchProperties.active, true)).orderBy(asc(searchProperties.readAt));
  const accounts = await keyAccounts();
  // Without its key a property waits quietly: adding the key wakes the worker.
  const due = rows.filter((row) => accounts.includes(row.account) && isDue(row));
  for (const property of due) await collectProperty(property, { budgetMs: 12 * 60_000 / due.length }).catch((error) => console.error('[search]', error instanceof Error ? error.message.slice(0, 200) : 'failed'));
}
