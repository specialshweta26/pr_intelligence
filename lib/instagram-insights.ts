import { and, eq, inArray, sql } from 'drizzle-orm';
import { getDb, getMeta, setMeta } from '@/lib/db';
import { instagramDays, instagramStories } from '@/lib/db/schema';
import { historyDay } from '@/lib/metric-history';
import { getOwnedInstagramAccounts, instagramGraph, ownedInstagramToken, validInstagramId } from '@/lib/owned-instagram';

const DAY = 86_400_000;
const HOUR = 3_600_000;
/** Days kept in step with Meta, which allows a period to be compared with the one before it. */
const historyDays = 90;
/** Days read in one refresh, so a new handle fills its history over a few refreshes. */
const daysPerRefresh = 30;
/** Meta keeps correcting a day for a while, and new followers arrive about two days late. */
const settlingDays = 3;
/** Meta fills in a day for some hours after it ends. */
const countingMs = 12 * HOUR;
/** True when a day was read before Meta had finished counting it, so its figures are too low. */
export const stillCounting = (day: string, readAt: Date) => readAt.getTime() - Date.parse(`${day}T08:00:00Z`) < countingMs;
export const reachWindows = [7, 30] as const;

type Project = { id: number; name: string };
type Entry = { name: string; values?: { value?: unknown }[]; total_value?: { value?: unknown; breakdowns?: { results?: { dimension_values?: string[]; value?: unknown }[] }[] } };
type Insights = { data?: Entry[] };
type StoryMedia = { id: string; caption?: string; media_type?: string; timestamp?: string; permalink?: string };
export type DayMetrics = Partial<Record<'reach' | 'reachFollowers' | 'reachOthers' | 'views' | 'viewsAds' | 'engaged' | 'interactions' | 'likes' | 'comments'
  | 'saves' | 'shares' | 'replies' | 'linkTaps' | 'websiteClicks' | 'profileViews' | 'newFollowers' | 'unfollows', number>>;
export type StoryMetrics = Partial<Record<'reach' | 'views' | 'replies' | 'shares' | 'follows' | 'profileVisits' | 'profileActivity' | 'interactions'
  | 'tapsForward' | 'tapsBack' | 'exits' | 'swipesForward', number>>;
export type ReachWindow = { start: string; end: string; reach?: number; reachAds?: number; reachFollowers?: number; reachOthers?: number; engaged?: number };
export const demographicBreakdowns = { country: 'Country', city: 'City', age: 'Age', gender: 'Gender' } as const;
export type InstagramInsights = {
  checkedAt: string; windows: Partial<Record<typeof reachWindows[number], ReachWindow>>;
  followers: Partial<Record<keyof typeof demographicBreakdowns, { label: string; value: number }[]>>;
  followersAt?: string; issues: string[];
};

const insightsKey = (projectId: number, accountId: string) => `instagram-insights:${projectId}:${accountId}`;
export const getInstagramInsights = (projectId: number, accountId: string) => getMeta<InstagramInsights>(insightsKey(projectId, accountId));

const count = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
const total = (data: Insights | undefined, name: string) => {
  const entry = data?.data?.find((row) => row.name === name);
  return count(entry?.total_value?.value ?? entry?.values?.[0]?.value);
};
const split = (data: Insights | undefined, name: string) => new Map((data?.data?.find((row) => row.name === name)?.total_value?.breakdowns?.[0]?.results ?? [])
  .flatMap(({ dimension_values, value }) => dimension_values?.length && count(value) !== undefined ? [[dimension_values.join(', '), count(value)!] as const] : []));
/** Drops what Meta did not return, so a missing figure is never stored as zero. */
const known = <T extends object>(metrics: T) => Object.fromEntries(Object.entries(metrics).filter(([, value]) => value !== undefined)) as T;

const dayTotals = { reach: 'reach', views: 'views', accounts_engaged: 'engaged', total_interactions: 'interactions', likes: 'likes', comments: 'comments', saves: 'saves',
  shares: 'shares', replies: 'replies', profile_links_taps: 'linkTaps', website_clicks: 'websiteClicks', profile_views: 'profileViews' } as const;

/**
 * A Meta reporting day ends at midnight Pacific time, 07:00 or 08:00 UTC, and is named by the date on
 * which it ends. The range keeps exactly the days that end between its two dates.
 */
const range = (firstDay: string, lastDay: string) => ({
  period: 'day', metric_type: 'total_value',
  since: Date.parse(`${firstDay}T06:30:00Z`) / 1000, until: Date.parse(`${lastDay}T08:30:00Z`) / 1000,
});
const shift = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
export const lastMetaDay = (now: Date) => new Date(now.getTime() - 8.5 * HOUR).toISOString().slice(0, 10);

type Read = (path: string, params: Record<string, string | number>) => Promise<{ data?: Insights; issue?: string }>;

async function readDay(read: Read, accountId: string, day: string, now: Date) {
  const path = `${accountId}/insights`;
  const [totals, followType, media, follows] = await Promise.all([
    read(path, { ...range(day, day), metric: Object.keys(dayTotals).join(',') }),
    read(path, { ...range(day, day), metric: 'reach', breakdown: 'follow_type' }),
    read(path, { ...range(day, day), metric: 'views', breakdown: 'media_product_type' }),
    read(path, { ...range(day, day), metric: 'follows_and_unfollows', breakdown: 'follow_type' }),
  ]);
  if (totals.issue) return { issue: totals.issue };
  const reach = split(followType.data, 'reach');
  const views = split(media.data, 'views');
  const changes = split(follows.data, 'follows_and_unfollows');
  // A recent day without any change has not been counted yet. It is not a day without new followers.
  const pending = ![...changes.values()].some(Boolean) && now.getTime() - Date.parse(`${day}T08:00:00Z`) < settlingDays * DAY;
  const metrics: DayMetrics = known({
    ...Object.fromEntries(Object.entries(dayTotals).map(([name, key]) => [key, total(totals.data, name)])),
    reachFollowers: reach.get('FOLLOWER'), reachOthers: reach.get('NON_FOLLOWER'),
    viewsAds: media.issue ? undefined : views.get('AD') ?? 0,
    newFollowers: follows.issue || pending ? undefined : changes.get('FOLLOWER') ?? 0,
    unfollows: follows.issue || pending ? undefined : changes.get('NON_FOLLOWER') ?? 0,
  });
  return { metrics };
}

async function readWindow(read: Read, accountId: string, length: number, end: string): Promise<ReachWindow | undefined> {
  const start = shift(end, 1 - length);
  const path = `${accountId}/insights`;
  const [totals, followType, media] = await Promise.all([
    read(path, { ...range(start, end), metric: 'reach,accounts_engaged' }),
    read(path, { ...range(start, end), metric: 'reach', breakdown: 'follow_type' }),
    read(path, { ...range(start, end), metric: 'reach', breakdown: 'media_product_type' }),
  ]);
  if (totals.issue) return undefined;
  const reach = split(followType.data, 'reach');
  return known({ start, end, reach: total(totals.data, 'reach'), engaged: total(totals.data, 'accounts_engaged'),
    reachFollowers: reach.get('FOLLOWER'), reachOthers: reach.get('NON_FOLLOWER'),
    reachAds: media.issue ? undefined : split(media.data, 'reach').get('AD') ?? 0 });
}

const storyTotals = { reach: 'reach', views: 'views', replies: 'replies', shares: 'shares', follows: 'follows', profile_visits: 'profileVisits',
  profile_activity: 'profileActivity', total_interactions: 'interactions' } as const;

/** Save the stories that are live now. Meta removes a story and its figures after 24 hours, so each read replaces the last. */
export async function collectInstagramStories(project: Project, accountId: string, token: string, now = new Date()) {
  const live = await instagramGraph<{ data?: StoryMedia[] }>(token, `${accountId}/stories`, { fields: 'id,caption,media_type,timestamp,permalink', limit: 100 });
  if (live.issue) return { saved: 0, issue: `Stories: ${live.issue}` };
  const stories = (live.data?.data ?? []).filter(({ id, timestamp }) => validInstagramId(id) && Number.isFinite(Date.parse(timestamp ?? '')));
  const rows: (typeof instagramStories.$inferInsert)[] = [];
  for (let index = 0; index < stories.length; index += 6) {
    rows.push(...await Promise.all(stories.slice(index, index + 6).map(async (story) => {
      const [totals, navigation] = await Promise.all([
        instagramGraph<Insights>(token, `${story.id}/insights`, { metric: Object.keys(storyTotals).join(',') }),
        instagramGraph<Insights>(token, `${story.id}/insights`, { metric: 'navigation', metric_type: 'total_value', breakdown: 'story_navigation_action_type' }),
      ]);
      const moves = split(navigation.data, 'navigation');
      const taps = (name: string) => navigation.issue ? undefined : moves.get(name) ?? (moves.size ? 0 : undefined);
      const metrics: StoryMetrics = known({
        ...Object.fromEntries(Object.entries(storyTotals).map(([name, key]) => [key, total(totals.data, name)])),
        tapsForward: taps('tap_forward'), tapsBack: taps('tap_back'), exits: taps('tap_exit'), swipesForward: taps('swipe_forward'),
      });
      return {
        projectId: project.id, accountId, storyId: story.id, publishedAt: new Date(story.timestamp!), mediaType: story.media_type === 'VIDEO' ? 'video' as const : 'image' as const,
        caption: story.caption?.slice(0, 500) ?? null, metrics, checkedAt: now,
        url: story.permalink && /^https:\/\/(?:www\.)?instagram\.com\//i.test(story.permalink) ? story.permalink : null,
      };
    })));
  }
  if (rows.length) await (await getDb()).insert(instagramStories).values(rows).onConflictDoUpdate({
    target: [instagramStories.projectId, instagramStories.accountId, instagramStories.storyId],
    // A figure Meta leaves out of a later read keeps its last value.
    set: { metrics: sql`${instagramStories.metrics} || excluded.metrics`, checkedAt: sql`excluded.checked_at`, url: sql`coalesce(excluded.url, ${instagramStories.url})` },
    setWhere: sql`${instagramStories.checkedAt} <= excluded.checked_at`,
  });
  const failed = rows.filter(({ metrics }) => !Object.keys(metrics as object).length).length;
  return { saved: rows.length, issue: failed ? `Stories: Meta has no figures yet for ${failed} of ${rows.length}.` : undefined };
}

/** Daily account figures, unique reach for set windows, follower demographics and live stories of one handle. */
export async function collectInstagramInsights(project: Project, accountId: string, options: { now?: Date; force?: boolean } = {}) {
  const { now = new Date(), force = false } = options;
  const token = await ownedInstagramToken(project.id, accountId);
  if (!token) return { days: 0, stories: 0, issues: ['Add a Meta token for this handle.'] };
  const read: Read = (path, params) => instagramGraph<Insights>(token, path, params);
  const db = await getDb();
  const stories = await collectInstagramStories(project, accountId, token, now);
  const issues = stories.issue ? [stories.issue] : [];

  const last = lastMetaDay(now);
  const wanted = Array.from({ length: historyDays }, (_, index) => shift(last, -index));
  const saved = new Map((await db.select({ day: instagramDays.day, at: instagramDays.recordedAt }).from(instagramDays)
    .where(and(eq(instagramDays.projectId, project.id), eq(instagramDays.accountId, accountId), inArray(instagramDays.day, wanted)))).map(({ day, at }) => [day, at]));
  const due = wanted.filter((day) => {
    const at = saved.get(day);
    if (!at) return true;
    const settled = at.getTime() - Date.parse(`${day}T08:00:00Z`) >= settlingDays * DAY;
    // A server reads every two hours, and an unfinished day is worth reading each time.
    return !settled && (force || now.getTime() - at.getTime() > (stillCounting(day, at) ? 1.5 : 6) * HOUR);
  }).slice(0, daysPerRefresh);
  let days = 0;
  for (let index = 0; index < due.length; index += 3) {
    const results = await Promise.all(due.slice(index, index + 3).map(async (day) => ({ day, ...await readDay(read, accountId, day, now) })));
    const rows = results.flatMap(({ day, metrics }) => metrics ? [{ projectId: project.id, accountId, day, metrics, recordedAt: now }] : []);
    if (rows.length) await db.insert(instagramDays).values(rows).onConflictDoUpdate({
      target: [instagramDays.projectId, instagramDays.accountId, instagramDays.day],
      set: { metrics: sql`${instagramDays.metrics} || excluded.metrics`, recordedAt: sql`excluded.recorded_at` },
    });
    days += rows.length;
    const issue = results.find((result) => result.issue)?.issue;
    // Every further day would meet the same limit or missing permission.
    if (issue) { issues.push(`Daily figures: ${issue}`); break; }
  }

  const previous = await getInstagramInsights(project.id, accountId);
  const today = historyDay(now);
  const result: InstagramInsights = { checkedAt: now.toISOString(), windows: previous?.windows ?? {}, followers: previous?.followers ?? {}, followersAt: previous?.followersAt, issues };
  if (force || !previous || days || historyDay(new Date(previous.checkedAt)) < today) {
    // Unique reach waits until its last day is counted.
    const end = lastMetaDay(new Date(now.getTime() - countingMs));
    for (const length of reachWindows) result.windows[length] = await readWindow(read, accountId, length, end) ?? result.windows[length];
    const groups = await Promise.all((Object.keys(demographicBreakdowns) as (keyof typeof demographicBreakdowns)[]).map(async (breakdown) => ({
      breakdown, reading: await read(`${accountId}/insights`, { metric: 'follower_demographics', period: 'lifetime', metric_type: 'total_value', breakdown }) })));
    for (const { breakdown, reading } of groups) {
      const values = [...split(reading.data, 'follower_demographics')].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
      if (values.length) { result.followers[breakdown] = values; result.followersAt = now.toISOString(); }
    }
    const refused = groups.find(({ reading }) => reading.issue)?.reading.issue;
    if (refused) issues.push(`Follower profile: ${refused}`);
  }
  await setMeta(insightsKey(project.id, accountId), result);
  return { days, stories: stories.saved, issues };
}

/** Every owned handle of the project. One handle failing does not stop the others. */
export async function refreshProjectInsights(project: Project, options: { now?: Date; force?: boolean } = {}) {
  const result = { handles: 0, days: 0, stories: 0, failed: 0 };
  for (const { accountId } of await getOwnedInstagramAccounts(project)) {
    if (!await ownedInstagramToken(project.id, accountId)) continue;
    try {
      const { days, stories } = await collectInstagramInsights(project, accountId, options);
      result.handles++; result.days += days; result.stories += stories;
    } catch (error) {
      result.failed++;
      console.error(`[instagram] insights failed for "${project.name}":`, error instanceof Error ? error.message : 'unknown error');
    }
  }
  return result;
}
