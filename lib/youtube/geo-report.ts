import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { mentions, youtubeBrandVideos, youtubeChannelGeography, youtubeChannels, youtubeCollectionWindows, youtubeQuotaLedger, youtubeVideoGeography, youtubeVideos } from '@/lib/db/schema';
import { geoRules } from './enrich';
import type { Segment } from './geography';
import { quotaDay } from './quota';
import { topicsOf, videosWhere, type VideoFilters } from './report';
import { hasTerm } from './relevance';

const v = youtubeVideos, bv = youtubeBrandVideos, vg = youtubeVideoGeography, cg = youtubeChannelGeography;
const n = sql<number>`count(*)`.mapWith(Number);
const segment = sql<Segment>`coalesce(${vg.segment}, 'unknown')`;

/** Counts behind the geography page. Views, engagement and sentiment are only added up once YouTube has approved it. */
export async function geography(projectId: number, filters: VideoFilters, previous: { from: Date; to: Date }, approved: boolean, own: string[]) {
  const db = await getDb();
  const cond = videosWhere(projectId, filters, 0);
  const base = () => db.select({ segment, n }).from(bv).innerJoin(v, eq(v.videoId, bv.videoId)).leftJoin(vg, eq(vg.videoId, v.videoId)).$dynamic();
  const date = filters.by === 'found' ? bv.firstSeenAt : v.publishedAt;
  const topics = (where: typeof cond) => db.execute(sql`select ${segment} as segment, topic, count(*)::int as n from ${bv} inner join ${v} on ${v.videoId} = ${bv.videoId} left join ${vg} on ${vg.videoId} = ${v.videoId}
    cross join lateral ${topicsOf} as words where ${where} group by 1, 2`).then(({ rows }) => rows as { segment: Segment; topic: string; n: number }[]);
  const [segments, [creators], days, channels, countries, now, before, totals, tones, rules] = await Promise.all([
    base().where(cond).groupBy(sql`1`),
    db.select({ n: sql<number>`count(distinct ${v.channelId})`.mapWith(Number) }).from(bv).innerJoin(v, eq(v.videoId, bv.videoId)).where(cond),
    db.select({ day: sql<string>`to_char(${date} at time zone 'Asia/Kolkata', 'YYYY-MM-DD')`, segment, n }).from(bv).innerJoin(v, eq(v.videoId, bv.videoId)).leftJoin(vg, eq(vg.videoId, v.videoId)).where(cond).groupBy(sql`1, 2`),
    db.select({ channelId: v.channelId, title: sql<string | null>`max(${v.channelTitle})`, status: sql<string | null>`max(${cg.status})`, country: sql<string | null>`max(${cg.country})`, segment, n }).from(bv).innerJoin(v, eq(v.videoId, bv.videoId))
      .leftJoin(vg, eq(vg.videoId, v.videoId)).leftJoin(cg, eq(cg.channelId, v.channelId)).where(cond).groupBy(v.channelId, sql`5`).orderBy(sql`6 desc`).limit(400),
    db.select({ country: sql<string>`coalesce(${cg.country}, 'unknown')`, n, channels: sql<number>`count(distinct ${v.channelId})`.mapWith(Number) }).from(bv).innerJoin(v, eq(v.videoId, bv.videoId)).leftJoin(cg, eq(cg.channelId, v.channelId)).where(cond).groupBy(sql`1`).orderBy(sql`2 desc`),
    topics(cond), topics(videosWhere(projectId, { ...filters, ...previous }, 0)),
    approved ? db.select({ views: sql<number>`sum(${v.views})`.mapWith(Number), likes: sql<number>`sum(${v.likes})`.mapWith(Number), comments: sql<number>`sum(${v.comments})`.mapWith(Number), from: sql<string | null>`min(${v.refreshedAt})`, to: sql<string | null>`max(${v.refreshedAt})` })
      .from(bv).innerJoin(v, eq(v.videoId, bv.videoId)).where(cond).then(([row]) => row) : null,
    approved ? db.select({ segment, sentiment: sql<string>`coalesce(lower(${mentions.sentiment}), 'unclassified')`, n }).from(bv).innerJoin(v, eq(v.videoId, bv.videoId)).leftJoin(vg, eq(vg.videoId, v.videoId))
      .leftJoin(mentions, and(eq(mentions.projectId, bv.projectId), eq(mentions.source, 'youtube'), eq(mentions.externalId, bv.videoId))).where(cond).groupBy(sql`1, 2`) : null,
    geoRules(),
  ]);
  // A tag that is only the brand's own name, or only a general one, says nothing about the subject.
  const plain = (text: string) => text.toLowerCase().replace(/[\s_-]+/g, '');
  const dull = new Set([...rules.ignoredTopics, ...own].map(plain));
  const useful = (rows: typeof now) => rows.filter(({ topic }) => !dull.has(plain(topic)) && !own.some((term) => hasTerm(topic, term) && plain(topic).length <= plain(term).length + 2));
  return {
    segments: Object.fromEntries(segments.map((row) => [row.segment, row.n])) as Partial<Record<Segment, number>>,
    total: segments.reduce((all, row) => all + row.n, 0), creators: creators.n, days, channels, countries, topics: useful(now), before: useful(before), totals, tones,
  };
}

/** The most viewed videos of each segment, by each video's own figure. */
export async function topBySegment(projectId: number, filters: VideoFilters, each = 5) {
  const db = await getDb();
  const ranked = db.select({ videoId: v.videoId, title: sql<string>`${v.title}`.as('title'), channel: sql<string | null>`${v.channelTitle}`.as('channel'), views: sql<number | null>`${v.views}`.mapWith(Number).as('views'), readAt: sql<Date>`${v.refreshedAt}`.mapWith(v.refreshedAt).as('read_at'), segment: segment.as('segment'),
    place: sql<number>`row_number() over (partition by coalesce(${vg.segment}, 'unknown') order by ${v.views} desc nulls last, ${v.videoId})`.mapWith(Number).as('place') })
    .from(bv).innerJoin(v, eq(v.videoId, bv.videoId)).leftJoin(vg, eq(vg.videoId, v.videoId)).where(videosWhere(projectId, filters, 0)).as('ranked');
  return db.select().from(ranked).where(sql`${ranked.place} <= ${each}`).orderBy(ranked.place);
}

/** Relevant videos of several brands by segment. A video about two brands counts for both. */
export async function brandsBySegment(projectIds: number[], filters: VideoFilters) {
  if (!projectIds.length) return [];
  const db = await getDb();
  return (await Promise.all(projectIds.map((id) => db.select({ segment, n }).from(bv).innerJoin(v, eq(v.videoId, bv.videoId)).leftJoin(vg, eq(vg.videoId, v.videoId)).where(videosWhere(id, filters, 0)).groupBy(sql`1`)
    .then((rows) => rows.map((row) => ({ ...row, projectId: id })))))).flat();
}

/** One channel: what it says of itself, where it is placed and why, and the brands it has made videos about. */
export async function creatorProfile(channelId: string, projectIds: number[]) {
  const db = await getDb();
  const [[row], brands, languages] = await Promise.all([
    db.select({ channel: youtubeChannels, geo: cg }).from(youtubeChannels).leftJoin(cg, eq(cg.channelId, youtubeChannels.channelId)).where(eq(youtubeChannels.channelId, channelId)),
    projectIds.length ? db.select({ projectId: bv.projectId, n, first: sql<Date>`min(${v.publishedAt})`.mapWith(v.publishedAt), last: sql<Date>`max(${v.publishedAt})`.mapWith(v.publishedAt), segments: sql<Segment[]>`jsonb_agg(distinct ${segment})` })
      .from(bv).innerJoin(v, eq(v.videoId, bv.videoId)).leftJoin(vg, eq(vg.videoId, v.videoId)).where(and(eq(v.channelId, channelId), eq(bv.relevant, true), inArray(bv.projectId, projectIds))).groupBy(bv.projectId) : [],
    db.select({ language: sql<string>`coalesce(${v.audioLanguage}, ${v.defaultLanguage}, 'not set')`, n }).from(v).where(eq(v.channelId, channelId)).groupBy(sql`1`).orderBy(sql`2 desc`),
  ]);
  return row ? { ...row, brands, languages } : null;
}

/** Relevant videos classified, and how many stay unknown. */
export async function geographyCoverage(projectIds: number[]) {
  if (!projectIds.length) return { videos: 0, classified: 0, unknown: 0, conflict: 0, byHand: 0 };
  const [row] = await (await getDb()).select({ videos: sql<number>`count(distinct ${bv.videoId})`.mapWith(Number), classified: sql<number>`count(distinct ${vg.videoId})`.mapWith(Number),
    unknown: sql<number>`count(distinct ${bv.videoId}) filter (where ${vg.segment} = 'unknown')`.mapWith(Number), conflict: sql<number>`count(distinct ${bv.videoId}) filter (where ${vg.segment} = 'conflict')`.mapWith(Number),
    byHand: sql<number>`count(distinct ${bv.videoId}) filter (where ${vg.manual} or ${cg.manual})`.mapWith(Number) })
    .from(bv).innerJoin(v, eq(v.videoId, bv.videoId)).leftJoin(vg, eq(vg.videoId, bv.videoId)).leftJoin(cg, eq(cg.channelId, v.channelId)).where(and(inArray(bv.projectId, projectIds), eq(bv.relevant, true)));
  return row;
}

/** Today's calls by endpoint, brand, kind of job and search words. */
export async function quotaBreakdown(now = new Date()) {
  const l = youtubeQuotaLedger, w = youtubeCollectionWindows;
  const rows = await (await getDb()).select({ endpoint: l.endpoint, projectId: l.projectId, query: w.query, kind: sql<string | null>`(select kind from youtube_collection_jobs where id = ${w.jobId})`, calls: sql<number>`sum(${l.calls})`.mapWith(Number) })
    .from(l).leftJoin(w, eq(w.id, l.windowId)).where(eq(l.day, quotaDay(now))).groupBy(l.endpoint, l.projectId, w.query, w.jobId).orderBy(desc(sql`5`));
  const by = (key: (row: (typeof rows)[number]) => string) => [...Map.groupBy(rows, key)].map(([label, list]) => ({ label, calls: list.reduce((all, { calls }) => all + calls, 0) })).toSorted((a, b) => b.calls - a.calls);
  const searches = rows.filter(({ endpoint }) => endpoint === 'search');
  return { endpoints: by(({ endpoint }) => endpoint), brands: by(({ projectId }) => String(projectId)), kinds: by(({ kind }) => kind ?? 'other'),
    words: [...Map.groupBy(searches, ({ query }) => query ?? '')].map(([label, list]) => ({ label, calls: list.reduce((all, { calls }) => all + calls, 0) })).toSorted((a, b) => b.calls - a.calls).slice(0, 10) };
}
