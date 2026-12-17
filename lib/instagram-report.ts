import { and, asc, desc, eq, gte, inArray, lt, lte, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { instagramAudienceItems, instagramDays, instagramProfiles, instagramStories } from '@/lib/db/schema';
import { ownedInstagramFormat } from '@/lib/instagram-format-report';
import type { InstagramFormat } from '@/lib/instagram-formats';
import { getInstagramInsights, stillCounting, type DayMetrics, type ReachWindow } from '@/lib/instagram-insights';
import type { AudienceSource } from '@/lib/instagram-audience-topics';
import { tagSignalsOf, type TagSignal } from '@/lib/instagram-tag-signals';
import { getTagReading } from '@/lib/instagram-tags';
import { followerHistory, periodChange } from '@/lib/metric-history';
import { getOwnedInstagramAccounts, getOwnedInstagramSnapshot, type OwnedInstagramSnapshot } from '@/lib/owned-instagram';

export type InstagramPost = Omit<OwnedInstagramSnapshot['posts'][number], 'format'> & { format: InstagramFormat };
type Day = { day: string; metrics: DayMetrics; counting?: boolean };
type Range = { start: string; end: string; from: string; to: string; previousStart: string; previousEnd: string };
const dayCount = (start: string, end: string) => Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1;
const istHour = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hourCycle: 'h23' });

/** Engagement is likes plus comments, the definition Konnect Insights uses. */
export const postEngagement = ({ likes, comments }: Pick<InstagramPost, 'likes' | 'comments'>) =>
  likes == null && comments == null ? null : (likes ?? 0) + (comments ?? 0);
/** Engagement as a percentage of the accounts reached, over the posts that have both figures. */
export function engagementRate(posts: Pick<InstagramPost, 'likes' | 'comments' | 'reach'>[]) {
  const measured = posts.filter((post) => post.reach && postEngagement(post) !== null);
  const reach = measured.reduce((sum, post) => sum + post.reach!, 0);
  return reach ? 100 * measured.reduce((sum, post) => sum + postEngagement(post)!, 0) / reach : null;
}

const add = (values: (number | null | undefined)[]) => values.reduce<number | null>((sum, value) => value == null ? sum : (sum ?? 0) + value, null);

/** Totals of a set of posts. A figure Meta returned for no post stays empty. */
export function postTotals(posts: InstagramPost[]) {
  const engagement = add(posts.map(postEngagement));
  const measured = posts.filter((post) => postEngagement(post) !== null).length;
  const reels = posts.filter(({ format }) => format === 'reel');
  const watched = reels.filter(({ totalWatchMs, averageWatchMs }) => totalWatchMs && averageWatchMs);
  const plays = watched.reduce((sum, post) => sum + post.totalWatchMs! / post.averageWatchMs!, 0);
  return {
    posts: posts.length, engagement, perPost: measured ? engagement! / measured : null, rate: engagementRate(posts),
    likes: add(posts.map(({ likes }) => likes)), comments: add(posts.map(({ comments }) => comments)), saves: add(posts.map(({ saves }) => saves)),
    shares: add(posts.map(({ shares }) => shares)), reposts: add(posts.map(({ reposts }) => reposts)), reach: add(posts.map(({ reach }) => reach)),
    views: add(posts.map(({ views }) => views)), interactions: add(posts.map(({ interactions }) => interactions)),
    reels: reels.length, reelViews: add(reels.map(({ views }) => views)), watchMs: add(reels.map(({ totalWatchMs }) => totalWatchMs)),
    averageWatchMs: plays ? watched.reduce((sum, post) => sum + post.totalWatchMs!, 0) / plays : null,
  };
}

/** What worked best among the posts: the top post, the format and the hour with the highest average engagement. */
export function bestOf(posts: InstagramPost[]) {
  const ranked = posts.filter((post) => postEngagement(post)).sort((a, b) => postEngagement(b)! - postEngagement(a)!);
  const average = (key: (post: InstagramPost) => string) => {
    const groups = new Map<string, number[]>();
    for (const post of ranked) groups.set(key(post), [...groups.get(key(post)) ?? [], postEngagement(post)!]);
    return [...groups].map(([label, values]) => ({ label, posts: values.length, average: values.reduce((sum, value) => sum + value, 0) / values.length }))
      .sort((a, b) => b.average - a.average);
  };
  return { post: ranked[0] ?? null, format: average(({ format }) => format)[0] ?? null,
    hour: average(({ date }) => date ? istHour.format(new Date(date)) : '').filter(({ label }) => label)[0] ?? null };
}

export function hashtagPerformance(posts: InstagramPost[]) {
  const groups = new Map<string, InstagramPost[]>();
  for (const post of posts) for (const tag of post.hashtags ?? []) groups.set(tag, [...groups.get(tag) ?? [], post]);
  return [...groups].map(([tag, tagged]) => ({ tag, posts: tagged.length, engagement: add(tagged.map(postEngagement)), rate: engagementRate(tagged) }))
    .sort((a, b) => b.posts - a.posts || (b.engagement ?? 0) - (a.engagement ?? 0));
}

/** Adds one account figure over the period, and compares its daily average when both periods are nearly complete.
 * A day Meta is still counting belongs to the total, but would make every average look like a fall. */
export function daySummary(current: Day[], previous: Day[], metric: keyof DayMetrics, length: number) {
  const read = (days: Day[]) => days.flatMap(({ metrics }) => metrics[metric] === undefined ? [] : [metrics[metric]!]);
  const [now, complete, before] = [read(current), read(current.filter(({ counting }) => !counting)), read(previous)];
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  // Meta reports a day after it ends and counts followers later, so the latest days may be missing.
  const comparable = complete.length > 0 && complete.length >= length - 3 && complete.length >= length / 2 && before.length >= length - 1 && mean(before) > 0;
  return { total: now.length ? now.reduce((sum, value) => sum + value, 0) : null, days: now.length, average: complete.length ? mean(complete) : now.length ? mean(now) : null,
    change: comparable ? 100 * (mean(complete) / mean(before) - 1) : null };
}

/** The period chosen by the reader matches one that Meta counts people for, or nothing. */
const windowFor = (windows: Partial<Record<number, ReachWindow>> | undefined, length: number) => windows?.[length];

export async function instagramReport(project: { id: number }, accountId: string, scope: Range) {
  const db = await getDb();
  const account = and(eq(instagramDays.projectId, project.id), eq(instagramDays.accountId, accountId));
  const [snapshot, insights, rows, saved, followers] = await Promise.all([
    getOwnedInstagramSnapshot(project.id, accountId), getInstagramInsights(project.id, accountId),
    db.select({ day: instagramDays.day, metrics: instagramDays.metrics, recordedAt: instagramDays.recordedAt }).from(instagramDays)
      .where(and(account, gte(instagramDays.day, scope.previousStart), lte(instagramDays.day, scope.end))).orderBy(asc(instagramDays.day)),
    db.select().from(instagramStories).where(and(eq(instagramStories.projectId, project.id), eq(instagramStories.accountId, accountId),
      gte(instagramStories.publishedAt, new Date(scope.from)), lt(instagramStories.publishedAt, new Date(scope.to)))).orderBy(desc(instagramStories.publishedAt)),
    followerHistory(project.id, [`instagram:${accountId}`], scope.end),
  ]);
  const length = dayCount(scope.start, scope.end);
  const days = rows.filter(({ day }) => day >= scope.start).map(({ day, metrics, recordedAt }) => ({ day, metrics, counting: stillCounting(day, recordedAt) }));
  const previous = rows.filter(({ day }) => day < scope.start);
  const posts: InstagramPost[] = (snapshot?.posts ?? []).filter(({ date }) => date && date >= scope.from && date < scope.to)
    .map((post) => ({ ...post, format: ownedInstagramFormat(post) }));
  const stories = saved.map((story) => ({ ...story, live: Date.now() - story.publishedAt.getTime() < 86_400_000 }));
  return { snapshot, insights, length, days, posts, stories, totals: postTotals(posts), readings: followers.get(`instagram:${accountId}`) ?? [],
    growth: periodChange(followers.get(`instagram:${accountId}`) ?? [], scope.start, scope.end), window: windowFor(insights?.windows, length),
    summary: (metric: keyof DayMetrics) => daySummary(days, previous, metric, length) };
}
export type InstagramReport = Awaited<ReturnType<typeof instagramReport>>;
export type InstagramStory = InstagramReport['stories'][number];

export function storyTotals(stories: Pick<InstagramStory, 'mediaType' | 'metrics'>[]) {
  const sum = (key: keyof InstagramStory['metrics']) => add(stories.map(({ metrics }) => metrics[key]));
  const measured = stories.filter(({ metrics }) => metrics.views && metrics.exits !== undefined);
  const views = measured.reduce((total, { metrics }) => total + metrics.views!, 0);
  return { stories: stories.length, videos: stories.filter(({ mediaType }) => mediaType === 'video').length,
    reach: sum('reach'), views: sum('views'), replies: sum('replies'), shares: sum('shares'), follows: sum('follows'), profileVisits: sum('profileVisits'),
    profileActivity: sum('profileActivity'), interactions: sum('interactions'), tapsForward: sum('tapsForward'), tapsBack: sum('tapsBack'), exits: sum('exits'),
    /** Share of story views that did not end with leaving stories. */
    stayed: views ? 100 * (1 - measured.reduce((total, { metrics }) => total + metrics.exits!, 0) / views) : null };
}

export type CommentTone = { positive: number; neutral: number; mixed: number; negative: number; unclassified: number; items: number };
const emptyTone = (): CommentTone => ({ positive: 0, neutral: 0, mixed: 0, negative: 0, unclassified: 0, items: 0 });

const handleItems = (project: { id: number }, accountId: string, scope: Pick<Range, 'from' | 'to'>, sources: AudienceSource[]) =>
  and(eq(instagramAudienceItems.projectId, project.id), eq(instagramAudienceItems.accountId, accountId), inArray(instagramAudienceItems.source, sources),
    gte(instagramAudienceItems.publishedAt, new Date(scope.from)), lt(instagramAudienceItems.publishedAt, new Date(scope.to)));

/** Posts by other people that tag this handle, newest first, and who wrote them. */
export async function instagramTagged(project: { id: number; name: string }, accountId: string, scope: Pick<Range, 'from' | 'to'>) {
  const [rows, reading, accounts] = await Promise.all([
    (await getDb()).select({ id: instagramAudienceItems.itemKey, body: instagramAudienceItems.body, author: instagramAudienceItems.author, caption: sql<string | null>`left(${instagramAudienceItems.body}, 160)`,
      publishedAt: instagramAudienceItems.publishedAt, sentiment: instagramAudienceItems.sentiment, details: instagramAudienceItems.details,
      followers: instagramProfiles.followers, following: instagramProfiles.following, authorPosts: instagramProfiles.posts, profileRead: instagramProfiles.checkedAt })
      .from(instagramAudienceItems).leftJoin(instagramProfiles, eq(instagramProfiles.username, sql`lower(${instagramAudienceItems.author})`)).where(handleItems(project, accountId, scope, ['tag'])).orderBy(desc(instagramAudienceItems.publishedAt), asc(instagramAudienceItems.itemKey)),
    getTagReading(project.id, accountId), getOwnedInstagramAccounts(project),
  ]);
  const handle = accounts.find((account) => account.accountId === accountId)?.username;
  const posts = rows.map(({ details, body, ...row }) => ({ ...row, ...details, foundBy: tagSignalsOf(body, handle, project.name), engagement: postEngagement({ likes: details?.likes ?? null, comments: details?.comments ?? null }) }));
  const tone = emptyTone();
  for (const { sentiment } of posts) { tone[sentiment]++; tone.items++; }
  const people = [...Map.groupBy(posts.filter(({ author }) => author), ({ author }) => author!)]
    .map(([name, group]) => ({ name, posts: group.length, engagement: add(group.map(({ engagement }) => engagement)) }));
  const found = (signal: TagSignal) => posts.filter(({ foundBy }) => foundBy.includes(signal)).length;
  return { posts, tone, people, reading, foundBy: { tag: found('tag'), mention: found('mention'), hashtag: found('hashtag') }, likes: add(posts.map(({ likes }) => likes)), comments: add(posts.map(({ comments }) => comments)),
    hiddenLikes: posts.filter(({ likes }) => likes === undefined).length };
}
export type InstagramTagged = Awaited<ReturnType<typeof instagramTagged>>;

/** Comments and replies on one handle: tone by day, by post and by commenter. */
export async function instagramComments(project: { id: number }, accountId: string, scope: Pick<Range, 'from' | 'to'>) {
  const day = sql<string>`to_char(${instagramAudienceItems.publishedAt} at time zone 'Asia/Kolkata', 'YYYY-MM-DD')`;
  const rows = await (await getDb()).select({ day, media: instagramAudienceItems.mediaId, author: instagramAudienceItems.author,
    sentiment: instagramAudienceItems.sentiment, items: sql<number>`count(distinct ${instagramAudienceItems.itemKey})::int` }).from(instagramAudienceItems)
    .where(handleItems(project, accountId, scope, ['comment', 'reply']))
    .groupBy(sql`1`, instagramAudienceItems.mediaId, instagramAudienceItems.author, instagramAudienceItems.sentiment);
  const group = (key: (row: typeof rows[number]) => string | null) => {
    const groups = new Map<string, CommentTone>();
    for (const row of rows) {
      const label = key(row);
      if (!label) continue;
      const tone = groups.get(label) ?? emptyTone();
      const sentiment = row.sentiment as keyof CommentTone;
      tone[sentiment in tone && sentiment !== 'items' ? sentiment : 'unclassified'] += row.items;
      tone.items += row.items;
      groups.set(label, tone);
    }
    return groups;
  };
  return { all: group(() => 'all').get('all') ?? emptyTone(), byDay: group((row) => row.day), byPost: group(({ media }) => media),
    people: [...group(({ author }) => author)].map(([name, tone]) => ({ name, ...tone })).sort((a, b) => b.items - a.items) };
}
