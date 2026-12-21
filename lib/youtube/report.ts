import { and, desc, eq, gte, inArray, isNull, lt, sql, type SQL } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { marketWhere } from '@/lib/markets';
import {
  mentions, youtubeChannelGeography, youtubeVideoGeography, youtubeBrandChannels, youtubeBrandSettings, youtubeBrandVideos, youtubeChannels, youtubeCollectionJobs, youtubeCollectionWindows, youtubeComments, youtubeKeywordGroups, youtubeVideos,
} from '@/lib/db/schema';
import { CATEGORIES, type Category } from './relevance';
import { addDays, dayStart, istDay, searchCore, searchQueries } from './windows';

const v = youtubeVideos, bv = youtubeBrandVideos, vg = youtubeVideoGeography, cg = youtubeChannelGeography;

/** Where a video is placed. One waiting to be classified counts as unknown. */
const part = (n: number) => sql`coalesce((select split_part(geo.placed, ':', ${sql.raw(String(n))}) from youtube_video_geography geo where geo.video_id = ${v.videoId}), ${sql.raw(n === 1 ? "'unknown'" : "''")})`;
/** Tags and hashtags, lower case and without "#". */
export const topicsOf = sql`(select distinct trim(both '# ' from lower(t)) as topic from (
  select jsonb_array_elements_text(coalesce(${v.tags}, '[]'::jsonb)) as t union all select (regexp_matches(${v.title} || ' ' || coalesce(${v.description}, ''), '#([^\\s#.,!?()|]{2,60})', 'g'))[1]) as words where length(trim(both '# ' from t)) between 2 and 60)`;

export type VideoFilters = {
  from: Date; to: Date;
  /** Which date the period applies to: when the video was published, or when it was first found. */
  by: 'published' | 'found';
  category?: Category; group?: number; channel?: string; side?: 'official' | 'others'; review?: 'pending'; found?: 'late'; show?: 'all' | 'irrelevant'; q?: string;
  /** The geography filter's choice, as on every other page. */
  market?: string;
  /** A tag or hashtag the uploader used. */
  topic?: string;
  /** The channel's country, `unknown` for none. */
  country?: string;
  sentiment?: string;
};

/** Found long after it was published, although the engine was already collecting. A backfilled video is not late. */
export const lateWhere = (hours: number) => sql`(${bv.firstSeenAt} - ${v.publishedAt} > make_interval(hours => ${hours}) and not (${bv.sources} ?| array['backfill', 'earlier']))`;

export function videosWhere(projectId: number, f: VideoFilters, lateHours: number) {
  const date = f.by === 'found' ? bv.firstSeenAt : v.publishedAt;
  const parts: (SQL | undefined)[] = [eq(bv.projectId, projectId), gte(date, f.from), lt(date, f.to),
    // The review list holds what the rules were unsure of, relevant or not.
    f.show === 'all' || f.review ? undefined : eq(bv.relevant, f.show !== 'irrelevant'),
    f.category && eq(bv.category, f.category), f.group ? sql`${bv.matchedGroups} @> ${JSON.stringify([f.group])}::jsonb` : undefined, f.channel ? eq(v.channelId, f.channel) : undefined,
    f.side === 'official' ? eq(bv.category, 'official') : f.side === 'others' ? sql`${bv.category} <> 'official'` : undefined,
    f.review && eq(bv.review, 'pending'), f.found === 'late' ? lateWhere(lateHours) : undefined,
    marketWhere(part(1), part(2), f.market), f.topic ? sql`${f.topic.toLowerCase()} in ${topicsOf}` : undefined,
    f.country ? sql`coalesce((select country from youtube_channel_geography where channel_id = ${v.channelId}), 'unknown') = ${f.country}` : undefined,
    f.sentiment ? sql`exists (select 1 from ${mentions} where ${mentions.projectId} = ${bv.projectId} and ${mentions.source} = 'youtube' and ${mentions.externalId} = ${v.videoId} and lower(${mentions.sentiment}) = ${f.sentiment})` : undefined,
    f.q ? sql`(${v.title} ilike ${`%${f.q.replace(/[%_\\]/g, '\\$&')}%`} or ${v.channelTitle} ilike ${`%${f.q.replace(/[%_\\]/g, '\\$&')}%`})` : undefined];
  return and(...parts);
}

/** The tags and hashtags uploaders put on a brand's videos, most used first. These are their words, not themes read by AI. */
export async function uploaderTags(projectId: number, filters: VideoFilters, limit = 40) {
  const { rows } = await (await getDb()).execute(sql`select words.topic, count(*)::int as n from ${bv} join ${v} on ${v.videoId} = ${bv.videoId}
    left join ${vg} on ${vg.videoId} = ${v.videoId} cross join lateral ${topicsOf} as words where ${videosWhere(projectId, filters, 0)} group by 1 order by 2 desc, 1 limit ${limit}`);
  return rows as { topic: string; n: number }[];
}

/** The brand's own record of a video on the other pages, which holds its sentiment and themes when it was analysed. */
const ofMention = and(eq(mentions.projectId, bv.projectId), eq(mentions.source, 'youtube'), eq(mentions.externalId, bv.videoId));

export const videosPerPage = 50;
export async function videoList(projectId: number, filters: VideoFilters, lateHours: number, order: 'newest' | 'views' | 'found' = 'newest', page = 1) {
  const db = await getDb();
  const cond = videosWhere(projectId, filters, lateHours);
  const [rows, [total]] = await Promise.all([
    db.select({ video: v, link: bv, geo: vg, creator: cg, mention: { sentiment: mentions.sentiment, topics: mentions.topics } }).from(bv).innerJoin(v, eq(v.videoId, bv.videoId)).leftJoin(vg, eq(vg.videoId, v.videoId)).leftJoin(cg, eq(cg.channelId, v.channelId)).leftJoin(mentions, ofMention).where(cond)
      .orderBy(order === 'views' ? sql`${v.views} desc nulls last` : order === 'found' ? desc(bv.firstSeenAt) : desc(v.publishedAt), v.videoId)
      .limit(videosPerPage).offset((page - 1) * videosPerPage),
    db.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(bv).innerJoin(v, eq(v.videoId, bv.videoId)).where(cond),
  ]);
  return { rows, total: total.n };
}

export async function overview(projectId: number, filters: VideoFilters, lateHours: number) {
  const db = await getDb();
  const cond = videosWhere(projectId, filters, lateHours);
  const count = sql<number>`count(*)`.mapWith(Number);
  const date = filters.by === 'found' ? bv.firstSeenAt : v.publishedAt;
  const everything = videosWhere(projectId, { ...filters, show: 'all' }, lateHours);
  const [categories, channels, groups, groupRows, days, [facts]] = await Promise.all([
    db.select({ category: bv.category, n: count }).from(bv).innerJoin(v, eq(v.videoId, bv.videoId)).where(cond).groupBy(bv.category).orderBy(sql`2 desc`),
    db.select({ channelId: v.channelId, title: sql<string | null>`max(${v.channelTitle})`, n: count, best: sql<number | null>`max(${v.views})`.mapWith(Number) }).from(bv).innerJoin(v, eq(v.videoId, bv.videoId)).where(cond).groupBy(v.channelId).orderBy(sql`3 desc`).limit(12),
    db.select().from(youtubeKeywordGroups).where(eq(youtubeKeywordGroups.projectId, projectId)),
    db.execute(sql`select g::int as id, count(*)::int as n from ${bv} inner join ${v} on ${v.videoId} = ${bv.videoId} cross join lateral jsonb_array_elements_text(${bv.matchedGroups}) as g where ${cond} group by 1`),
    db.select({ day: sql<string>`to_char(${date} at time zone 'Asia/Kolkata', 'YYYY-MM-DD')`, official: sql<number>`count(*) filter (where ${bv.category} = 'official')`.mapWith(Number), n: count }).from(bv).innerJoin(v, eq(v.videoId, bv.videoId)).where(cond).groupBy(sql`1`),
    db.select({
      all: count, relevant: sql<number>`count(*) filter (where ${bv.relevant})`.mapWith(Number), pending: sql<number>`count(*) filter (where ${bv.review} = 'pending')`.mapWith(Number),
      late: sql<number>`count(*) filter (where ${bv.relevant} and ${lateWhere(lateHours)})`.mapWith(Number), official: sql<number>`count(*) filter (where ${bv.relevant} and ${bv.category} = 'official')`.mapWith(Number),
      channels: sql<number>`count(distinct ${v.channelId}) filter (where ${bv.relevant})`.mapWith(Number),
    }).from(bv).innerJoin(v, eq(v.videoId, bv.videoId)).where(everything),
  ]);
  const matched = new Map((groupRows.rows as { id: number; n: number }[]).map(({ id, n }) => [id, n]));
  return {
    facts, channels, days,
    categories: categories.map(({ category, n }) => ({ category: category as Category, label: CATEGORIES[category as Category] ?? category, n })),
    groups: groups.map((group) => ({ id: group.id, name: group.name, kind: group.kind, active: group.active, n: matched.get(group.id) ?? 0 })).toSorted((a, b) => b.n - a.n),
  };
}

/** Relevant videos found in the last `days`, published well before that: what the backfill and rechecks turned up. */
export async function olderFoundRecently(projectId: number, days = 7, limit = 8) {
  return (await getDb()).select({ video: v, link: bv }).from(bv).innerJoin(v, eq(v.videoId, bv.videoId))
    .where(and(eq(bv.projectId, projectId), eq(bv.relevant, true), sql`${bv.firstSeenAt} > now() - make_interval(days => ${days})`, sql`${bv.firstSeenAt} - ${v.publishedAt} > interval '7 days'`, sql`not (${bv.sources} ? 'earlier')`))
    .orderBy(desc(bv.firstSeenAt)).limit(limit);
}

export async function videoDetail(projectId: number, videoId: string) {
  const db = await getDb();
  const [row] = await db.select({ video: v, link: bv, geo: vg, creator: cg, mention: { sentiment: mentions.sentiment, topics: mentions.topics } }).from(bv).innerJoin(v, eq(v.videoId, bv.videoId)).leftJoin(vg, eq(vg.videoId, v.videoId)).leftJoin(cg, eq(cg.channelId, v.channelId)).leftJoin(mentions, ofMention).where(and(eq(bv.projectId, projectId), eq(bv.videoId, videoId)));
  if (!row) return null;
  const comments = await db.select().from(youtubeComments).where(eq(youtubeComments.videoId, videoId)).orderBy(desc(youtubeComments.publishedAt)).limit(200);
  return { ...row, comments };
}

export async function brandChannels(projectId: number) {
  return (await getDb()).select({ link: youtubeBrandChannels, channel: youtubeChannels }).from(youtubeBrandChannels)
    .leftJoin(youtubeChannels, eq(youtubeChannels.channelId, youtubeBrandChannels.channelId)).where(eq(youtubeBrandChannels.projectId, projectId))
    .orderBy(youtubeBrandChannels.status, desc(youtubeBrandChannels.priority), desc(youtubeBrandChannels.relevantVideos));
}

// ---- collection health ----

export const CELL = {
  done: 'Completed', running: 'In progress', pending: 'Waiting', partial: 'Partly collected', failed: 'Failed', quota: 'Waiting for quota', recheck: 'Recheck waiting', none: 'Not searched',
} as const;
export type CellState = keyof typeof CELL;
type Span = { query: string | null; region?: string | null; status: string; priority: number; startAt: Date; endAt: Date; kind: string };

/** Is `[from, to]` covered by the finished spans, allowing no gap? */
function covered(spans: { startAt: Date; endAt: Date }[], from: number, to: number) {
  let reached = from;
  for (const { startAt, endAt } of spans.toSorted((a, b) => a.startAt.getTime() - b.startAt.getTime())) {
    if (startAt.getTime() > reached) break;
    reached = Math.max(reached, endAt.getTime());
  }
  return reached >= to;
}

/** One day of one brand. "Completed" means every present search was read to its last page for the whole day, not that YouTube showed every video. */
export function cellState(windows: Span[], queries: string[], day: string, now = new Date(), regions: string[] = []): CellState {
  const from = dayStart(day).getTime(), end = dayStart(addDays(day, 1)).getTime();
  const here = windows.filter(({ startAt, endAt }) => startAt.getTime() < end && endAt.getTime() > from);
  const has = (status: string, base = true) => here.some((w) => w.status === status && (!base || w.priority !== 5) && (!base || w.kind !== 'reconcile'));
  if (has('running', false)) return 'running';
  // Every target country is a search of its own; the worldwide extra is not needed for a day to count.
  const finished = queries.filter((query) => (regions.length ? regions : [null]).every((region) => covered(here.filter((w) => searchCore(w.query) === searchCore(query) && (region === null || (w.region ?? '') === region) && w.status === 'done'), from, end)));
  if (queries.length && finished.length === queries.length) {
    return here.some((w) => ['pending', 'quota'].includes(w.status)) ? 'recheck' : 'done';
  }
  if (has('failed')) return 'failed';
  if (has('partial')) return 'partial';
  if (has('quota')) return 'quota';
  if (has('pending')) return 'pending';
  if (end > now.getTime() && here.some((w) => w.status === 'done')) return 'running';
  return here.some((w) => w.status === 'done') ? 'partial' : 'none';
}

export async function coverage(projectIds: number[], days: string[], termsPerSearch: number) {
  if (!projectIds.length || !days.length) return new Map<number, Map<string, CellState>>();
  const db = await getDb();
  const w = youtubeCollectionWindows;
  const from = dayStart(days.reduce((a, b) => a < b ? a : b)), to = dayStart(addDays(days.reduce((a, b) => a > b ? a : b), 1));
  const [windows, groups, brands] = await Promise.all([
    db.select({ projectId: w.projectId, query: w.query, region: w.region, status: w.status, priority: w.priority, startAt: w.startAt, endAt: w.endAt, kind: youtubeCollectionJobs.kind }).from(w)
      .innerJoin(youtubeCollectionJobs, eq(youtubeCollectionJobs.id, w.jobId)).where(and(inArray(w.projectId, projectIds), isNull(w.channelId), lt(w.startAt, to), sql`${w.endAt} > ${from.toISOString()}::timestamptz`)),
    db.select().from(youtubeKeywordGroups).where(and(inArray(youtubeKeywordGroups.projectId, projectIds), eq(youtubeKeywordGroups.active, true))),
    db.select().from(youtubeBrandSettings).where(inArray(youtubeBrandSettings.projectId, projectIds)),
  ]);
  return new Map(projectIds.map((id) => {
    const own = windows.filter(({ projectId }) => projectId === id);
    const queries = searchQueries(groups.filter(({ projectId }) => projectId === id), brands.find(({ projectId }) => projectId === id)?.excludeTerms ?? [], termsPerSearch).map(({ query }) => query);
    const targets = brands.find(({ projectId }) => projectId === id)?.targetCountries ?? [];
    return [id, new Map(days.map((day) => [day, cellState(own, queries, day, undefined, targets.length ? targets : [''])]))];
  }));
}

/** Everything behind one cell of the matrix. */
export async function dayDetail(projectId: number, day: string) {
  const w = youtubeCollectionWindows;
  return (await getDb()).select({ window: w, kind: youtubeCollectionJobs.kind }).from(w).innerJoin(youtubeCollectionJobs, eq(youtubeCollectionJobs.id, w.jobId))
    .where(and(eq(w.projectId, projectId), isNull(w.channelId), sql`${w.startAt} < ${dayStart(addDays(day, 1)).toISOString()}::timestamptz`, sql`${w.endAt} > ${dayStart(day).toISOString()}::timestamptz`))
    .orderBy(w.startAt, w.id).limit(200);
}

export async function collectionTotals(projectIds: number[], lateHours: number) {
  const db = await getDb();
  const none = { windows: [] as { projectId: number; kind: string; status: string; n: number; pages: number }[], brands: [] as { projectId: number; videos: number; relevant: number; seenAgain: number; late: number; pending: number }[], unique: 0 };
  if (!projectIds.length) return none;
  const w = youtubeCollectionWindows;
  const n = sql<number>`count(*)`.mapWith(Number);
  const [windows, brands, [unique]] = await Promise.all([
    db.select({ projectId: w.projectId, kind: youtubeCollectionJobs.kind, status: w.status, n, pages: sql<number>`sum(${w.pages})`.mapWith(Number) }).from(w).innerJoin(youtubeCollectionJobs, eq(youtubeCollectionJobs.id, w.jobId)).where(inArray(w.projectId, projectIds)).groupBy(w.projectId, youtubeCollectionJobs.kind, w.status),
    db.select({ projectId: bv.projectId, videos: n, relevant: sql<number>`count(*) filter (where ${bv.relevant})`.mapWith(Number), seenAgain: sql<number>`sum(${bv.timesSeen} - 1)`.mapWith(Number),
      late: sql<number>`count(*) filter (where ${bv.relevant} and ${lateWhere(lateHours)})`.mapWith(Number), pending: sql<number>`count(*) filter (where ${bv.review} = 'pending')`.mapWith(Number) })
      .from(bv).innerJoin(v, eq(v.videoId, bv.videoId)).where(inArray(bv.projectId, projectIds)).groupBy(bv.projectId),
    db.select({ n: sql<number>`count(distinct ${bv.videoId})`.mapWith(Number) }).from(bv).where(inArray(bv.projectId, projectIds)),
  ]);
  return { windows, brands, unique: unique.n };
}

/** Days until the waiting backfill windows are done, at what the daily budget leaves for them and the calls each window has needed so far. */
export function backfillDaysLeft(waiting: number, settings: { searchesPerDay: number; reservedSearches: number }, callsPerWindow = 1) {
  const daily = settings.searchesPerDay - settings.reservedSearches;
  return !waiting ? 0 : daily > 0 ? Math.ceil(waiting * Math.max(1, callsPerWindow) / daily) : null;
}
export const recentDays = (n: number, now = new Date()) => Array.from({ length: n }, (_, i) => addDays(istDay(now), -i));
