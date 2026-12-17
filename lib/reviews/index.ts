import { getAgilitasScope, agilitasNativeWhere } from '@/lib/agilitas-scope-server';
import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { reviewSources, reviews } from '@/lib/db/schema';
import { fetchAppStoreReviews } from './appstore';
import { fetchGooglePlacesReviews, googlePlacesEnabled } from './googleplaces';
import { fetchYelpReviews, yelpEnabled } from './yelp';

const TZ = 'Europe/Rome';

const reviewTopics = [
  { id: 'fit', label: 'Sizing & fit', pattern: '\\m(siz(e|es|ing)|true to size|too tight|too loose|runs small|runs large)\\M' },
  { id: 'quality', label: 'Product quality', pattern: '\\m(quality|durability|defective|broken|damaged|material|stitching|sole separated)\\M' },
  { id: 'delivery', label: 'Delivery', pattern: '\\m(deliver(y|ed)|shipp(ed|ing)|courier|parcel|order received|tracking number)\\M' },
  { id: 'returns', label: 'Returns & refunds', pattern: '\\m(return(s|ed)?|refund(s|ed)?|exchang(e|ed|es))\\M' },
  { id: 'support', label: 'Customer support', pattern: '\\m(customer (care|service|support)|support team|help desk|helpline)\\M' },
  { id: 'price', label: 'Price & value', pattern: '\\m(pric(e|es|ing)|overpriced|expensive|affordable|value for money)\\M' },
];
const reviewText = sql`(coalesce(${reviews.title}, '') || ' ' || ${reviews.content})`;

/**
 * Interroga le fonti configurate e salva le recensioni nuove.
 * Le fonti "upload" non si interrogano: sono state popolate una volta sola
 * al momento dell'import, non hanno un endpoint da rileggere.
 */
export async function ingestReviews(projectId: number): Promise<{ tried: number; fetched: number }> {
  const db = await getDb();
  const sources = await db.select().from(reviewSources).where(eq(reviewSources.projectId, projectId));
  let tried = 0;
  let fetched = 0;

  for (const src of sources) {
    if (src.type === 'upload') continue;
    tried++;
    let raw: Awaited<ReturnType<typeof fetchAppStoreReviews>> = [];
    try {
      if (src.type === 'appstore') raw = await fetchAppStoreReviews(src.identifier, src.country ?? 'us');
      else if (src.type === 'googleplaces') raw = await fetchGooglePlacesReviews(src.identifier);
      else if (src.type === 'yelp') raw = await fetchYelpReviews(src.identifier);
    } catch (e) {
      console.error(`[reviews] fetch fallita per la fonte #${src.id} (${src.type} · ${src.identifier}):`, e);
    }
    if (raw.length) {
      fetched += raw.length;
      const rows = raw.map((r) => ({ projectId, sourceId: src.id, ...r }));
      // onConflictDoNothing SENZA target: reviews ha un solo vincolo UNIQUE
      // (source_id, external_id), quindi ogni conflitto è già inequivocabile.
      for (let i = 0; i < rows.length; i += 100) {
        await db.insert(reviews).values(rows.slice(i, i + 100)).onConflictDoNothing();
      }
    }
    await db.update(reviewSources).set({ lastFetchedAt: new Date() }).where(eq(reviewSources.id, src.id));
  }
  return { tried, fetched };
}

export type ReviewSourceRow = {
  id: number; type: string; identifier: string; label: string;
  country: string | null; lastFetchedAt: Date | null;
  total: number; avgRating: number | null;
};

export type ReviewRow = {
  id: number; rating: number; title: string | null; content: string;
  author: string | null; url: string | null; publishedAt: Date;
  sourceLabel: string; sourceType: string;
};

export type ReviewStats = {
  googlePlacesEnabled: boolean;
  yelpEnabled: boolean;
  sources: ReviewSourceRow[];
  total: number;
  avgRating: number | null;
  /** Indice 0 = un voto, ... indice 4 = cinque voti. Su tutto lo storico. */
  distribution: number[];
  /** Ultimi 30 giorni vs i 30 prima: per dire se sta migliorando o peggiorando. */
  recentAvg: number | null;
  priorAvg: number | null;
  trend: { week: string; avgRating: number | null; n: number }[];
  topics: { id: string; label: string; total: number; lowRated: number; average: number }[];
  selectedTopic: string | null;
  recent: ReviewRow[];
};

export async function reviewStats(projectId: number, weeks = 12, topicId?: string): Promise<ReviewStats> {
  const db = await getDb();
  const scope = await getAgilitasScope();
  const project = eq(reviews.projectId, projectId);
  const selectedDates = agilitasNativeWhere(reviews.publishedAt, scope);
  const selectedSource = scope?.source && scope.source !== 'reviews' ? sql`exists (
    select 1 from ${reviewSources} where ${reviewSources.id} = ${reviews.sourceId} and ${reviewSources.type} = ${scope.source})` : undefined;
  const base = and(project, selectedDates, selectedSource)!;
  const zone = scope ? 'Asia/Kolkata' : TZ;


  const sourceRows = await db.select({
    id: reviewSources.id, type: reviewSources.type, identifier: reviewSources.identifier,
    label: reviewSources.label, country: reviewSources.country, lastFetchedAt: reviewSources.lastFetchedAt,
    total: sql<number>`count(${reviews.id})`,
    avgRating: sql<number | null>`avg(${reviews.rating})`,
  }).from(reviewSources)
    .leftJoin(reviews, and(eq(reviews.sourceId, reviewSources.id), selectedDates))
    .where(and(eq(reviewSources.projectId, projectId), scope?.source && scope.source !== 'reviews' ? eq(reviewSources.type, scope.source) : undefined))
    .groupBy(reviewSources.id);

  const sources: ReviewSourceRow[] = sourceRows.map((s) => ({
    ...s, total: Number(s.total), avgRating: s.avgRating === null ? null : Math.round(Number(s.avgRating) * 100) / 100,
  }));

  const [totals] = await db.select({
    total: sql<number>`count(*)`, avg: sql<number | null>`avg(${reviews.rating})`,
  }).from(reviews).where(base);

  const distRows = await db.select({ rating: reviews.rating, n: sql<number>`count(*)` })
    .from(reviews).where(base).groupBy(reviews.rating);
  const distribution = [0, 0, 0, 0, 0];
  for (const r of distRows) { const i = Number(r.rating) - 1; if (i >= 0 && i < 5) distribution[i] = Number(r.n); }

  const since30 = new Date(Date.now() - 30 * 86400_000);
  const since60 = new Date(Date.now() - 60 * 86400_000);
  const themeWindow = new Date(Date.now() - 90 * 86400_000);
  const selectedTopic = reviewTopics.find((topic) => topic.id === topicId);
  const [recentP] = await db.select({ avg: sql<number | null>`avg(${reviews.rating})` }).from(reviews)
    .where(and(base, scope ? undefined : gte(reviews.publishedAt, since30)));
  const [priorP] = await db.select({ avg: sql<number | null>`avg(${reviews.rating})` }).from(reviews)
    .where(and(project, selectedSource, scope ? agilitasNativeWhere(reviews.publishedAt, scope, undefined, true) : and(gte(reviews.publishedAt, since60), sql`${reviews.publishedAt} < ${since30}`)));

  const since = new Date(Date.now() - weeks * 7 * 86400_000);
  const trendRows = (await db.execute(sql`
    SELECT to_char(date_trunc('week', published_at AT TIME ZONE ${zone}), 'YYYY-MM-DD') AS week,
      avg(rating) AS avg, count(*) AS n
    FROM reviews
    WHERE ${base} ${scope ? sql`` : sql`AND published_at >= ${since.toISOString()}::timestamptz`}
    GROUP BY 1 ORDER BY 1
  `)).rows as { week: string; avg: number | null; n: number }[];

  const topicValues = sql.join(reviewTopics.map(({ id, label, pattern }) => sql`(${id}::text, ${label}::text, ${pattern}::text)`), sql`, `);
  const topics = (await db.execute(sql`
    SELECT topic.id, topic.label, count(*)::int AS total,
      count(*) FILTER (WHERE ${reviews.rating} <= 2)::int AS low_rated,
      avg(${reviews.rating})::float8 AS average
    FROM ${reviews}
    JOIN (VALUES ${topicValues}) AS topic(id, label, pattern) ON ${reviewText} ~* topic.pattern
    WHERE ${base} ${scope ? sql`` : sql`AND ${reviews.publishedAt} >= ${themeWindow.toISOString()}::timestamptz`}
    GROUP BY topic.id, topic.label ORDER BY total DESC, topic.label
  `)).rows as { id: string; label: string; total: number; low_rated: number; average: number }[];

  const recentRows = await db.select({
    id: reviews.id, rating: reviews.rating, title: reviews.title, content: reviews.content,
    author: reviews.author, url: reviews.url, publishedAt: reviews.publishedAt,
    sourceLabel: reviewSources.label, sourceType: reviewSources.type,
  }).from(reviews)
    .innerJoin(reviewSources, eq(reviewSources.id, reviews.sourceId))
    .where(and(base, selectedTopic ? and(
      scope ? undefined : gte(reviews.publishedAt, themeWindow), sql`${reviewText} ~* ${selectedTopic.pattern}`,
    ) : undefined))
    .orderBy(desc(reviews.publishedAt))
    .limit(30);

  return {
    googlePlacesEnabled: googlePlacesEnabled(),
    yelpEnabled: yelpEnabled(),
    sources,
    total: Number(totals?.total ?? 0),
    avgRating: totals?.avg === null || totals?.avg === undefined ? null : Math.round(Number(totals.avg) * 100) / 100,
    distribution,
    recentAvg: recentP?.avg === null || recentP?.avg === undefined ? null : Math.round(Number(recentP.avg) * 100) / 100,
    priorAvg: priorP?.avg === null || priorP?.avg === undefined ? null : Math.round(Number(priorP.avg) * 100) / 100,
    trend: trendRows.map((r) => ({
      week: r.week, n: Number(r.n),
      avgRating: r.avg === null ? null : Math.round(Number(r.avg) * 100) / 100,
    })),
    recent: recentRows,
    topics: topics.map(({ id, label, total, low_rated, average }) => ({ id, label, total, lowRated: low_rated, average })),
    selectedTopic: selectedTopic?.id ?? null,
  };
}
