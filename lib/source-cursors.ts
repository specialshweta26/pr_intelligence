import { and, eq, sql } from 'drizzle-orm';
import { getDb, getMeta, setMeta } from '@/lib/db';
import { sourceCursors } from '@/lib/db/schema';

// Where each source stopped, for each brand and search term. A source that accepts a start date is asked only
// for what is new since its last good read, with an overlap; one that has never read a term, or was off for a
// long time, catches up the whole window the app keeps.

/** The window the app keeps, and the furthest a catch-up reaches. */
export const CATCH_UP_DAYS = 90;
/** Sources index late and do not sort exactly, so each read reaches this much further back. */
export const OVERLAP_MS = 2 * 3600_000;
const DAY = 86_400_000;
/** Aggregates over timestamps come back as text. */
const asDate = (value: unknown) => (value ? new Date(value as string) : null);

export type Cursor = typeof sourceCursors.$inferSelect;

export async function readCursors(projectId: number) {
  const db = await getDb();
  const rows = await db.select().from(sourceCursors).where(eq(sourceCursors.projectId, projectId));
  return new Map(rows.map((row) => [`${row.source}|${row.term}`, row]));
}

/** The start date for a read of these terms: the oldest last good read minus the overlap, or the full window. */
export function sinceFor(cursors: Map<string, Pick<Cursor, 'lastOkAt'>>, source: string, terms: string[], now = new Date()) {
  const floor = now.getTime() - CATCH_UP_DAYS * DAY;
  const reads = terms.map((term) => cursors.get(`${source}|${term}`)?.lastOkAt?.getTime());
  if (!reads.length || reads.some((read) => read === undefined)) return new Date(floor);
  return new Date(Math.max(floor, Math.min(...reads as number[]) - OVERLAP_MS));
}

/** Record a read. A good one moves the resume point to when it started; a failed one keeps it, so the next read covers the gap. */
export async function saveCursors(projectId: number, source: string, terms: string[], result: { ok: boolean; startedAt: Date; count: number; error?: string }) {
  if (!terms.length) return;
  const db = await getDb();
  const now = new Date();
  // Searches of one brand can share a term, and one save may not write the same row twice.
  await db.insert(sourceCursors).values([...new Set(terms)].map((term) => ({
    projectId, source, term, lastTryAt: now, lastCount: result.count,
    lastOkAt: result.ok ? result.startedAt : null, lastError: result.ok ? null : (result.error ?? 'Failed').slice(0, 300),
  }))).onConflictDoUpdate({
    target: [sourceCursors.projectId, sourceCursors.source, sourceCursors.term],
    set: {
      lastTryAt: sql`excluded.last_try_at`, lastCount: sql`excluded.last_count`, lastError: sql`excluded.last_error`,
      lastOkAt: sql`coalesce(greatest(excluded.last_ok_at, ${sourceCursors.lastOkAt}), ${sourceCursors.lastOkAt}, excluded.last_ok_at)`,
    },
  });
}

/** Each source's state for a brand: its oldest resume point across terms, and its latest error. */
export async function cursorSummary(projectId: number) {
  const db = await getDb();
  return db.select({
    source: sourceCursors.source, terms: sql<number>`count(*)`.mapWith(Number),
    oldestOk: sql<Date | null>`min(${sourceCursors.lastOkAt})`.mapWith(asDate), newestOk: sql<Date | null>`max(${sourceCursors.lastOkAt})`.mapWith(asDate),
    lastTry: sql<Date | null>`max(${sourceCursors.lastTryAt})`.mapWith(asDate), failing: sql<number>`count(*) filter (where ${sourceCursors.lastError} is not null)`.mapWith(Number),
    error: sql<string | null>`(array_agg(${sourceCursors.lastError} order by ${sourceCursors.lastTryAt} desc) filter (where ${sourceCursors.lastError} is not null))[1]`,
  }).from(sourceCursors).where(and(eq(sourceCursors.projectId, projectId))).groupBy(sourceCursors.source);
}

/** A source that refuses every request (rate limit, timeout, quota) is left alone for this long, instead of making each refresh wait for it. */
export const PAUSE_MS = 6 * 3600_000;
const PAUSES_KEY = 'source_pauses';
const REFUSED = /\b429\b|rate.?limit|timed? ?out|timeout|quota|too many requests|tokens are used up/i;
export type SourcePauses = Record<string, { until: string; reason: string }>;

export async function sourcePauses(now = new Date()): Promise<SourcePauses> {
  const pauses = (await getMeta<SourcePauses>(PAUSES_KEY)) ?? {};
  return Object.fromEntries(Object.entries(pauses).filter(([, pause]) => Date.parse(pause.until) > now.getTime()));
}

/** After a refresh: pause a source whose every request was refused; lift the pause of one that answered. */
export async function updatePauses(outcomes: Map<string, { ok: boolean; errors: string[] }>, now = new Date()) {
  const pauses = await sourcePauses(now);
  for (const [source, { ok, errors }] of outcomes) {
    if (ok) delete pauses[source];
    else if (errors.length && errors.every((error) => REFUSED.test(error))) {
      pauses[source] = { until: new Date(now.getTime() + PAUSE_MS).toISOString(), reason: errors[0].slice(0, 200) };
    }
  }
  await setMeta(PAUSES_KEY, pauses);
  return pauses;
}
