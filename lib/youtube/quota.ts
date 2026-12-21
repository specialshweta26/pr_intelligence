import { and, eq, gte, sql } from 'drizzle-orm';
import { getDb, getMeta, setMeta } from '@/lib/db';
import { youtubeQuotaUsage } from '@/lib/db/schema';
import { youtubeSettings, type YoutubeSettings } from './settings';

// One quota for every brand and job. YouTube counts searches as calls and everything else as units, and starts
// again at midnight Pacific time. Usage is saved before each call, so a stopped worker never forgets what it spent.

export type QuotaCategory = 'search' | 'scheduled' | 'general';
const BLOCK_KEY = 'youtube_quota_block';

const pacificDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' });
/** The YouTube quota day a moment belongs to. */
export const quotaDay = (now = new Date()) => pacificDay.format(now);

/** The next midnight in California: when the day's quota starts again. */
export function nextQuotaReset(now = new Date()) {
  const today = quotaDay(now);
  // The offset changes twice a year, so step in minutes near the boundary rather than assume 24 hours.
  let at = new Date(Math.ceil(now.getTime() / 60_000) * 60_000);
  while (quotaDay(at) === today) at = new Date(at.getTime() + (quotaDay(new Date(at.getTime() + 3_600_000)) === today ? 3_600_000 : 60_000));
  return at;
}

export async function quotaUsed(now = new Date()) {
  const rows = await (await getDb()).select().from(youtubeQuotaUsage).where(eq(youtubeQuotaUsage.day, quotaDay(now)));
  const used = (category: QuotaCategory) => rows.find((row) => row.category === category)?.used ?? 0;
  return { search: used('search'), scheduled: used('scheduled'), general: used('general') };
}

/** When YouTube has said the quota is used up, nothing is asked until it starts again. */
export async function quotaBlockedUntil(now = new Date()) {
  const until = await getMeta<string>(BLOCK_KEY);
  return until && Date.parse(until) > now.getTime() ? new Date(until) : null;
}
export const blockQuota = (until: Date) => setMeta(BLOCK_KEY, until.toISOString());

/** Scheduled searches (priority 1 to 3) may use the whole budget; backfill and extras leave the reserve untouched. */
export function searchesAllowed(priority: number, used: { search: number; scheduled: number }, settings: Pick<YoutubeSettings, 'searchesPerDay' | 'reservedSearches'>) {
  const left = settings.searchesPerDay - used.search;
  if (priority <= 3) return Math.max(0, left);
  return Math.max(0, left - Math.max(0, settings.reservedSearches - used.scheduled));
}

export class QuotaError extends Error {
  constructor(message: string, readonly until: Date) { super(message); }
}

/** Take `units` from the budget before a call, or refuse. */
export async function spend(kind: 'search' | 'general', units: number, priority: number, now = new Date()) {
  const blocked = await quotaBlockedUntil(now);
  if (blocked) throw new QuotaError('YouTube reported the daily quota as used up.', blocked);
  const [settings, used] = await Promise.all([youtubeSettings(), quotaUsed(now)]);
  const left = kind === 'search' ? searchesAllowed(priority, used, settings) : settings.unitsPerDay - used.general;
  if (left < units) {
    throw new QuotaError(kind === 'search' && settings.searchesPerDay - used.search >= units
      ? 'The searches left today are kept for the scheduled collection.' : `Today's ${kind === 'search' ? 'search' : 'unit'} budget is used up.`, nextQuotaReset(now));
  }
  const day = quotaDay(now);
  const categories: QuotaCategory[] = kind === 'search' ? (priority <= 3 ? ['search', 'scheduled'] : ['search']) : ['general'];
  await (await getDb()).insert(youtubeQuotaUsage).values(categories.map((category) => ({ day, category, used: units })))
    .onConflictDoUpdate({ target: [youtubeQuotaUsage.day, youtubeQuotaUsage.category], set: { used: sql`${youtubeQuotaUsage.used} + excluded.used` } });
}

/** Usage over the last days, for the health page. */
export async function quotaHistory(days = 14, now = new Date()) {
  const from = quotaDay(new Date(now.getTime() - days * 86_400_000));
  return (await getDb()).select().from(youtubeQuotaUsage).where(and(gte(youtubeQuotaUsage.day, from))).orderBy(youtubeQuotaUsage.day);
}
