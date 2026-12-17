import { and, inArray, like, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { meta } from '@/lib/db/schema';
import { adPlatforms, projectAdAccounts, type AdAccount, type AdPlatform } from '@/lib/instagram-ads';
import { instagramGraph, ownedInstagramToken } from '@/lib/owned-instagram';

/**
 * Reach counts each person once, so the reach of days, ads or placements cannot be added up.
 * Meta is asked for the exact period instead, and its answer is kept for a while.
 */
type Level = 'account' | 'campaign' | 'ad';
type Saved = { at: string; issue?: string; reach: Record<string, number> };
type Part = { key: string; account: AdAccount; level: Level; platform?: AdPlatform };
type Period = { start: string; end: string };
type Page = { data?: { campaign_id?: string; ad_id?: string; reach?: string }[]; paging?: { next?: string; cursors?: { after?: string } } };

const prefix = 'ad-reach:';
const keep = 2 * 3_600_000;
const retry = 10 * 60_000;
const fresh = (saved: Saved | undefined, now: Date) => Boolean(saved && now.getTime() - Date.parse(saved.at) < (saved.issue ? retry : keep));
const platforms = Object.keys(adPlatforms) as AdPlatform[];

/** The lists need each ad in the chosen placement. Campaigns and totals are also needed in every placement. */
const partsFor = (accounts: AdAccount[], { start, end }: Period, platform?: AdPlatform): Part[] => accounts.flatMap((account) => {
  const part = (level: Level, within?: AdPlatform) => ({ account, level, platform: within, key: `${prefix}${account.accountId}:${start}:${end}:${within ?? 'all'}:${level}` });
  return [part('ad', platform), ...[undefined, ...platforms].flatMap((within) => [part('account', within), part('campaign', within)])];
});

async function saved(parts: Part[]) {
  const rows = parts.length ? await (await getDb()).select().from(meta).where(inArray(meta.key, parts.map(({ key }) => key))) : [];
  return new Map(rows.map(({ key, value }) => [key, value as Saved]));
}

async function readPart(token: string, { account, level, platform }: Part, { start, end }: Period): Promise<{ reach: Record<string, number> } | { issue: string }> {
  const reach: Record<string, number> = {};
  const within = platform === 'other' ? { operator: 'NOT_IN', value: ['instagram', 'facebook'] } : platform && { operator: 'IN', value: [platform] };
  const seen = new Set<string>();
  let after: string | undefined;
  do {
    const { data, issue } = await instagramGraph<Page>(token, `${account.accountId}/insights`, {
      level, fields: level === 'account' ? 'reach' : `${level}_id,reach`, time_range: JSON.stringify({ since: start, until: end }), limit: 500,
      ...(within ? { filtering: JSON.stringify([{ field: 'publisher_platform', ...within }]) } : {}), ...(after ? { after } : {}),
    }, fetch, 60_000);
    if (issue) return { issue };
    for (const row of data?.data ?? []) {
      const count = Number(row.reach);
      if (Number.isFinite(count)) reach[(level === 'ad' ? row.ad_id : level === 'campaign' ? row.campaign_id : 'total') ?? ''] = count;
    }
    const next = data?.paging?.next ? data.paging.cursors?.after : undefined;
    if (next && seen.has(next)) return { issue: 'Meta repeated a page of ads.' };
    if (next) seen.add(next);
    after = next;
  } while (after);
  return { reach };
}

const running = new Map<string, Promise<void>>();
/** Asks Meta for what is not saved yet, or is too old. Two open pages share one request. */
export async function collectAdReach(projectId: number, period: Period, platform?: AdPlatform, now = new Date()) {
  const parts = partsFor(await projectAdAccounts(projectId), period, platform);
  const known = await saved(parts);
  await Promise.all(parts.filter(({ key }) => !fresh(known.get(key), now)).map((part) => {
    const started = running.get(part.key) ?? (async () => {
      const token = await ownedInstagramToken(projectId, part.account.handle);
      const result = token ? await readPart(token, part, period) : { issue: 'The handle that reads this ad account has no Meta token.' };
      // After a failure the older figures stay, and the next visit tries again.
      const value: Saved = { at: now.toISOString(), reach: known.get(part.key)?.reach ?? {}, ...result };
      await (await getDb()).insert(meta).values({ key: part.key, value }).onConflictDoUpdate({ target: meta.key, set: { value } });
    })().finally(() => running.delete(part.key));
    running.set(part.key, started);
    return started;
  }));
  await (await getDb()).delete(meta).where(and(like(meta.key, `${prefix}%`), sql`(${meta.value}->>'at')::timestamptz < ${new Date(now.getTime() - 86_400_000).toISOString()}::timestamptz`));
}

/** Saved reach for the Ads tab. People reached by two ad accounts may be the same, so totals exist only when one account reached anyone. */
export async function savedAdReach(accounts: AdAccount[], period: Period, platform?: AdPlatform, campaign?: string, now = new Date()) {
  const parts = partsFor(accounts, period, platform);
  const known = await saved(parts);
  const merged = (level: Level, within?: AdPlatform) => parts.filter((part) => part.level === level && part.platform === within).map(({ key }) => known.get(key)?.reach ?? {});
  const campaigns = (within?: AdPlatform): Record<string, number> => Object.assign({}, ...merged('campaign', within));
  const total = (within?: AdPlatform) => {
    if (campaign) return campaigns(within)[campaign] ?? null;
    const counts = merged('account', within).flatMap(({ total: count }) => count ? [count] : []);
    return counts.length === 1 ? counts[0] : null;
  };
  return {
    pending: parts.some(({ key }) => !fresh(known.get(key), now)), issue: parts.map(({ key }) => known.get(key)?.issue).find(Boolean),
    total: total(platform), platforms: Object.fromEntries(platforms.map((key) => [key, total(key)])) as Record<AdPlatform, number | null>,
    campaigns: campaigns(platform), ads: Object.assign({}, ...merged('ad', platform)) as Record<string, number>,
  };
}
export type AdReach = Awaited<ReturnType<typeof savedAdReach>>;
