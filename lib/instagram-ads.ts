import { and, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { adAccounts, adDays, ads } from '@/lib/db/schema';
import { instagramGraph, ownedInstagramToken } from '@/lib/owned-instagram';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const historyDays = 90;
/** Meta adds a purchase to the day of the ad for up to 28 days. */
const creditDays = 28;
const recentDays = 3;
const daysPerRequest = 7;

type Action = { action_type?: string; value?: string };
type Row = { ad_id?: string; ad_name?: string; campaign_id?: string; campaign_name?: string; adset_name?: string; date_start?: string; publisher_platform?: string;
  spend?: string; impressions?: string; inline_link_clicks?: string; actions?: Action[]; action_values?: Action[] };
type Page<T> = { data?: T[]; paging?: { next?: string; cursors?: { after?: string } } };
type AdDetails = { id: string; created_time?: string; effective_status?: string; preview_shareable_link?: string; creative?: { instagram_permalink_url?: string } };
type MetaAdAccount = { id?: string; name?: string; currency?: string; timezone_name?: string; insights?: { data?: { spend?: string }[] } };
export type AdAccount = typeof adAccounts.$inferSelect;
/** `spend` covers the last 90 days, and is null when Meta did not give it. */
export type ReadableAdAccount = { id: string; name: string; currency: string; timezone: string; spend: number | null };
export type AdAccountChoice = ReadableAdAccount & { connected: boolean; taken: boolean };
export class AdAccountError extends Error {
  constructor(readonly code: 'access' | 'used' | 'currency') { super(code); }
}

const shift = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
/** The date in the ad account's own time zone, which Meta uses for its days. */
export const dayIn = (timezone: string, at: Date) => new Intl.DateTimeFormat('sv-SE', { timeZone: timezone }).format(at);
const amount = (value: unknown) => { const parsed = Number(value ?? 0); return Number.isFinite(parsed) && parsed > 0 ? parsed : 0; };

/** Meta repeats one sale under several names, so only the widest name it returns is read. Adding them would count a sale two or three times. */
const purchaseNames = ['omni_purchase', 'purchase', 'offsite_conversion.fb_pixel_purchase'];
export function purchasesOf(actions: Action[] | undefined) {
  for (const name of purchaseNames) {
    const found = actions?.find(({ action_type }) => action_type === name);
    if (found) return amount(found.value);
  }
  return 0;
}

const metaLink = (value?: string) => value && /^https:\/\/(?:(?:www\.)?(?:instagram|facebook)\.com|fb\.me)\//i.test(value) ? value : null;

/** The ad accounts that a token can read. */
async function readableAdAccounts(token: string, withSpend = false): Promise<{ accounts: ReadableAdAccount[]; issue?: string }> {
  const accounts: ReadableAdAccount[] = [];
  let after: string | undefined;
  for (let page = 0; page < 5; page++) {
    const { data, issue } = await instagramGraph<Page<MetaAdAccount>>(token, 'me/adaccounts',
      { fields: `id,name,currency,timezone_name${withSpend ? `,insights.date_preset(last_${historyDays}d){spend}` : ''}`, limit: 100, ...(after ? { after } : {}) }, fetch, 15_000);
    // The spend only helps to choose, so the list must not fail because of it.
    if (issue && withSpend) return readableAdAccounts(token);
    if (issue) return { accounts, issue };
    for (const { id, name, currency, timezone_name, insights } of data?.data ?? []) {
      if (id && /^act_\d+$/.test(id) && currency && timezone_name) accounts.push({ id, name: name || id, currency, timezone: timezone_name, spend: withSpend ? amount(insights?.data?.[0]?.spend) : null });
    }
    after = data?.paging?.next ? data.paging.cursors?.after : undefined;
    if (!after) break;
  }
  return { accounts };
}

export const projectAdAccounts = async (projectId: number) =>
  (await getDb()).select().from(adAccounts).where(eq(adAccounts.projectId, projectId)).orderBy(adAccounts.name);

/** What a brand can choose from: its own accounts first, then the rest by recent spend. Without a token only its own accounts are listed. */
export async function adAccountChoices(projectId: number, token: string | null): Promise<{ accounts: AdAccountChoice[]; issue?: string }> {
  const [{ accounts, issue }, saved] = await Promise.all([token ? readableAdAccounts(token, true) : { accounts: [], issue: undefined }, (await getDb()).select().from(adAccounts)]);
  const own = saved.filter((account) => account.projectId === projectId);
  // An account stays listed when the token has lost access to it, so it can still be removed.
  const unreadable = own.filter(({ accountId }) => !accounts.some(({ id }) => id === accountId))
    .map(({ accountId, name, currency, timezone }) => ({ id: accountId, name, currency, timezone, spend: null }));
  const all = [...accounts, ...unreadable].map((account) => {
    const holder = saved.find(({ accountId }) => accountId === account.id);
    return { ...account, connected: holder?.projectId === projectId, taken: Boolean(holder && holder.projectId !== projectId) };
  });
  return { issue, accounts: all.sort((a, b) => Number(b.connected) - Number(a.connected) || (b.spend ?? 0) - (a.spend ?? 0) || a.name.localeCompare(b.name)) };
}

/** Makes these the ad accounts of the brand, or changes nothing. A removed account takes its saved figures with it. */
export async function setAdAccounts(projectId: number, handle: string, accountIds: string[]) {
  const saved = await projectAdAccounts(projectId);
  const kept = saved.filter(({ accountId }) => accountIds.includes(accountId));
  const removed = saved.filter((account) => !kept.includes(account)).map(({ accountId }) => accountId);
  const wanted = [...new Set(accountIds)].filter((id) => !kept.some(({ accountId }) => accountId === id));
  let added: ReadableAdAccount[] = [];
  if (wanted.length) {
    const token = await ownedInstagramToken(projectId, handle);
    added = token ? (await readableAdAccounts(token)).accounts.filter(({ id }) => wanted.includes(id)) : [];
    if (added.length !== wanted.length) throw new AdAccountError('access');
  }
  if (added.length && new Set([...kept, ...added].map(({ currency }) => currency)).size > 1) throw new AdAccountError('currency');
  await (await getDb()).transaction(async (tx) => {
    if (removed.length) await tx.delete(adAccounts).where(and(eq(adAccounts.projectId, projectId), inArray(adAccounts.accountId, removed)));
    if (!added.length) return;
    const rows = await tx.insert(adAccounts).values(added.map(({ id, name, currency, timezone }) => ({ accountId: id, projectId, handle, name, currency, timezone }))).onConflictDoNothing().returning();
    if (rows.length !== added.length) throw new AdAccountError('used');
  });
  return { added: added.length, removed: removed.length };
}

/** Every row of a range, or nothing. A part of a range would look like a drop in spend. */
async function readRange(token: string, accountId: string, since: string, until: string) {
  const rows: Row[] = [];
  const seen = new Set<string>();
  let after: string | undefined;
  do {
    const { data, issue } = await instagramGraph<Page<Row>>(token, `${accountId}/insights`, {
      level: 'ad', time_increment: 1, time_range: JSON.stringify({ since, until }), breakdowns: 'publisher_platform', limit: 500,
      fields: 'ad_id,ad_name,campaign_id,campaign_name,adset_name,spend,impressions,inline_link_clicks,actions,action_values',
      ...(after ? { after } : {}),
    }, fetch, 60_000);
    if (issue) return { issue };
    rows.push(...data?.data ?? []);
    const next = data?.paging?.next ? data.paging.cursors?.after : undefined;
    if (next && seen.has(next)) return { issue: 'Meta repeated a page of ads.' };
    if (next) seen.add(next);
    after = next;
  } while (after);
  return { rows };
}

/** A limit, or a missing or expired permission, does not improve with a shorter range. */
const final = (issue: string) => /code (?:4|10|17|32|190|200|613|80\d{3})$/.test(issue);

async function saveRange(account: AdAccount, days: string[], rows: Row[], now: Date) {
  const known = new Map<string, typeof ads.$inferInsert>();
  const values = new Map<string, AdFigures & { adId: string; day: string; platform: string }>();
  for (const row of rows) {
    if (!row.ad_id || !row.date_start || !days.includes(row.date_start)) continue;
    // Minor placements are saved together. A large account has a thousand rows a day otherwise.
    const platform = adPlatform(row.publisher_platform ?? '');
    const key = `${row.ad_id}:${row.date_start}:${platform}`;
    const sum = sumAds([values.get(key) ?? none(), { spend: amount(row.spend), impressions: amount(row.impressions), clicks: amount(row.inline_link_clicks), purchases: purchasesOf(row.actions), value: purchasesOf(row.action_values) }]);
    known.set(row.ad_id, { adId: row.ad_id, accountId: account.accountId, name: row.ad_name || row.ad_id, campaignId: row.campaign_id ?? '', campaign: row.campaign_name || 'Unnamed campaign', adset: row.adset_name ?? '' });
    values.set(key, { adId: row.ad_id, day: row.date_start, platform, ...sum });
  }
  const read = Object.fromEntries(days.map((day) => [day, now.toISOString()]));
  await (await getDb()).transaction(async (tx) => {
    // Locking the account keeps a manual and a scheduled reading from mixing their rows.
    const [held] = await tx.select({ id: adAccounts.accountId }).from(adAccounts)
      .where(and(eq(adAccounts.accountId, account.accountId), eq(adAccounts.projectId, account.projectId))).for('update');
    if (!held) return;
    const own = tx.select({ id: ads.adId }).from(ads).where(eq(ads.accountId, account.accountId));
    await tx.delete(adDays).where(and(inArray(adDays.day, days), inArray(adDays.adId, own)));
    const names = [...known.values()];
    for (let at = 0; at < names.length; at += 500) await tx.insert(ads).values(names.slice(at, at + 500)).onConflictDoUpdate({ target: ads.adId,
      set: { name: sql`excluded.name`, campaignId: sql`excluded.campaign_id`, campaign: sql`excluded.campaign`, adset: sql`excluded.adset` } });
    const figures = [...values.values()];
    for (let at = 0; at < figures.length; at += 500) await tx.insert(adDays).values(figures.slice(at, at + 500));
    await tx.update(adAccounts).set({ days: sql`${adAccounts.days} || ${JSON.stringify(read)}::jsonb` }).where(eq(adAccounts.accountId, account.accountId));
  });
  return [...known.keys()];
}

/** Start date, status and link of each ad. Meta leaves out deleted ads, which keep the name from their figures. */
async function readDetails(token: string, accountId: string, ids: string[]) {
  const db = await getDb();
  for (let at = 0; at < ids.length; at += 50) {
    const { data, issue } = await instagramGraph<Page<AdDetails>>(token, `${accountId}/ads`, {
      fields: 'id,created_time,effective_status,preview_shareable_link,creative{instagram_permalink_url}', limit: 50,
      filtering: JSON.stringify([{ field: 'id', operator: 'IN', value: ids.slice(at, at + 50) }]),
    }, fetch, 30_000);
    if (issue) return issue;
    for (const ad of data?.data ?? []) await db.update(ads).set({
      status: ad.effective_status ?? null, url: metaLink(ad.creative?.instagram_permalink_url) ?? metaLink(ad.preview_shareable_link),
      createdAt: ad.created_time && Number.isFinite(Date.parse(ad.created_time)) ? new Date(ad.created_time) : null,
    }).where(and(eq(ads.adId, ad.id), eq(ads.accountId, accountId)));
  }
}

/** Days to read, newest first: new ones, the latest few at each reading, and days that may still gain purchases once a day. */
export function dueDays(days: Record<string, string>, timezone: string, now: Date, force = false) {
  const today = dayIn(timezone, now);
  return Array.from({ length: historyDays }, (_, index) => shift(today, -index)).filter((day, age) => {
    if (!days[day]) return true;
    const hours = (now.getTime() - Date.parse(days[day])) / HOUR;
    if (age < recentDays) return force || hours > 1.5;
    if (age < creditDays) return hours > 20;
    // One last reading once the purchases of the day are complete.
    return dayIn(timezone, new Date(days[day])) < shift(day, creditDays);
  });
}

export async function collectAds(project: { id: number }, options: { now?: Date; force?: boolean; budgetMs?: number } = {}) {
  const { now = new Date(), force = false, budgetMs = 10 * 60_000 } = options;
  const stop = Date.now() + budgetMs;
  const db = await getDb();
  const result = { days: 0, issues: [] as string[] };
  for (const account of await projectAdAccounts(project.id)) {
    const token = await ownedInstagramToken(project.id, account.handle);
    let issue = token ? undefined : 'The handle that reads this ad account has no Meta token.';
    const queue = dueDays(account.days, account.timezone, now, force);
    const seen = new Set<string>();
    let size = daysPerRequest;
    while (token && queue.length && Date.now() < stop) {
      let length = 1;
      while (length < size && length < queue.length && queue[length] === shift(queue[0], -length)) length++;
      const days = queue.slice(0, length);
      const range = await readRange(token, account.accountId, days[length - 1], days[0]);
      if (range.issue !== undefined) {
        if (length > 1 && !final(range.issue)) { size = Math.ceil(length / 2); continue; }
        issue = `Meta did not give the ads of ${days[0]}: ${range.issue}`;
        break;
      }
      for (const id of await saveRange(account, days, range.rows, now) ?? []) seen.add(id);
      queue.splice(0, length);
      result.days += length;
    }
    if (token && seen.size) {
      const refused = await readDetails(token, account.accountId, [...seen]);
      if (refused) issue ??= `Meta did not give the start dates and links of some ads: ${refused}`;
    }
    await db.update(adAccounts).set({ issue: issue ?? null, checkedAt: now }).where(eq(adAccounts.accountId, account.accountId));
    if (issue) result.issues.push(`${account.name}: ${issue}`);
  }
  return result;
}

export type AdFigures = { spend: number; impressions: number; clicks: number; purchases: number; value: number };
const none = (): AdFigures => ({ spend: 0, impressions: 0, clicks: 0, purchases: 0, value: 0 });
export const sumAds = (rows: AdFigures[]) => rows.reduce((sum, row) => {
  for (const key of Object.keys(sum) as (keyof AdFigures)[]) sum[key] += row[key];
  return sum;
}, none());
const over = (part: number, whole: number) => whole > 0 ? part / whole : null;
/** Ratios come from the totals. Averaging the ratios of single ads would let a tiny ad weigh as much as a large one. */
export const adRates = (figures: AdFigures) => ({
  roas: over(figures.value, figures.spend), costPerPurchase: over(figures.spend, figures.purchases),
  clickRate: over(100 * figures.clicks, figures.impressions), costPerThousand: over(1000 * figures.spend, figures.impressions),
});

export const adPlatform = (platform: string) => platform === 'instagram' || platform === 'facebook' ? platform : 'other';
export const adPlatforms = { instagram: 'Instagram', facebook: 'Facebook', other: 'Other' } as const;
export type AdPlatform = keyof typeof adPlatforms;

type Range = { start: string; end: string; previousStart: string };
export async function adsReport(projectId: number, range: Range, filters: { platform?: AdPlatform; campaign?: string; day?: string } = {}, now = new Date()) {
  const db = await getDb();
  const accounts = await projectAdAccounts(projectId);
  if (!accounts.length) return null;
  const rows = await db.select({ day: adDays.day, platform: adDays.platform, spend: adDays.spend, impressions: adDays.impressions, clicks: adDays.clicks, purchases: adDays.purchases, value: adDays.value,
    id: ads.adId, name: ads.name, accountId: ads.accountId, campaignId: ads.campaignId, campaign: ads.campaign, adset: ads.adset, status: ads.status, createdAt: ads.createdAt, url: ads.url })
    .from(adDays).innerJoin(ads, eq(ads.adId, adDays.adId))
    .where(and(inArray(ads.accountId, accounts.map(({ accountId }) => accountId)), gte(adDays.day, range.previousStart), lte(adDays.day, range.end)));
  type Entry = typeof rows[number];
  const inPlatform = (row: Entry) => !filters.platform || adPlatform(row.platform) === filters.platform;
  const inCampaign = (row: Entry) => !filters.campaign || row.campaignId === filters.campaign;
  const inRange = rows.filter(({ day }) => day >= range.start);
  const charted = inRange.filter((row) => inPlatform(row) && inCampaign(row));
  // One chosen day narrows the figures and the lists, while the chart keeps the whole period.
  const inDay = ({ day }: Entry) => !filters.day || day === filters.day;
  const period = inRange.filter(inDay);
  const chosen = charted.filter(inDay);
  const before = rows.filter((row) => row.day < range.start && inPlatform(row) && inCampaign(row));

  const calendar = (start: string, end: string) => { const days: string[] = []; for (let day = start; day <= end; day = shift(day, 1)) days.push(day); return days; };
  const isRead = (day: string) => accounts.every(({ days }) => days[day]);
  const isOver = (day: string) => accounts.every(({ days, timezone }) => days[day] && dayIn(timezone, new Date(days[day])) > day);
  // A day that has not begun in every ad account is not missing.
  const days = calendar(range.start, range.end).filter((day) => accounts.some(({ timezone }) => day <= dayIn(timezone, now)));
  const complete = days.filter(isOver);
  const previousDays = calendar(range.previousStart, shift(range.start, -1));
  const comparable = !filters.day && complete.length > 0 && complete.length >= days.length - 1 && previousDays.every(isOver);
  const finished = new Set(complete);
  const daily = { now: sumAds(chosen.filter(({ day }) => finished.has(day))), before: sumAds(before) };
  const change = (key: keyof AdFigures) => comparable && daily.before[key] > 0
    ? 100 * (daily.now[key] / complete.length / (daily.before[key] / previousDays.length) - 1) : null;

  const groups = <T>(entries: Entry[], key: (row: Entry) => string, describe: (row: Entry) => T) =>
    [...Map.groupBy(entries, key)].map(([id, group]) => { const figures = sumAds(group); return { id, ...describe(group[0]), ...figures, ...adRates(figures) }; }).sort((a, b) => b.spend - a.spend);
  const byDay = Map.groupBy(charted, ({ day }) => day);
  const totals = sumAds(chosen);
  return {
    accounts, totals, rates: adRates(totals), change, previousRoas: comparable ? adRates(daily.before).roas : null,
    currency: accounts[0].currency, timezones: [...new Set(accounts.map(({ timezone }) => timezone))],
    days: days.map((day) => { const entries = byDay.get(day) ?? []; return { day, read: isRead(day), counting: isRead(day) && !isOver(day), ...sumAds(entries),
      spendOn: Object.fromEntries(Object.keys(adPlatforms).map((key) => [key, sumAds(entries.filter(({ platform }) => adPlatform(platform) === key)).spend])) as Record<AdPlatform, number> }; }),
    platforms: groups(period.filter(inCampaign), ({ platform }) => adPlatform(platform), () => ({})),
    campaigns: groups(period.filter(inPlatform), ({ campaignId }) => campaignId, ({ campaign, accountId }) => ({ name: campaign, accountId })),
    ads: groups(chosen, ({ id }) => id, ({ name, campaign, adset, status, createdAt, url }) => ({ name, campaign, adset, status, createdAt, url })),
  };
}
export type AdsReport = NonNullable<Awaited<ReturnType<typeof adsReport>>>;
