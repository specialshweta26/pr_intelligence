import { loadProjectCoverage } from '@/lib/one8-coverage';
import { eq, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { adAccounts, adDays, ads, projects } from '@/lib/db/schema';
import { getOwnedInstagramAccounts, getOwnedInstagramSnapshot, type OwnedInstagramSnapshot } from '@/lib/owned-instagram';
import { NEWS_SOURCES } from '@/lib/connectors';
import { coverageDuplicates, isNewsWrapper } from '@/lib/brand-events';
import { FLAT_NEWS_VIEWS, newsReachTable, outletKey, VISITS_PER_VISITOR, type NewsBasis } from '@/lib/news-views';
import { outletMatcher } from '@/lib/outlet-match';
import { outletList } from '@/lib/outlets';
import { youtubeAnalysisOff } from '@/lib/youtube/jobs';
import { publicationName } from '@/lib/pr-intelligence';

// ---------------------------------------------------------------------------
// Earned Media Value — "quanto vale in rupie questa copertura?"
//
// È la domanda che arriva sempre dal management, ed è anche la metrica più
// abusata del settore: chi la vende come un numero preciso sta bluffando.
// Qui è dichiaratamente una STIMA, con ogni assunzione visibile a schermo e
// ogni cifra ricalcolabile a mano. Regole scelte per essere conservative:
//  - se conosciamo la reach reale la usiamo, altrimenti stimiamo per tipo fonte;
//  - la copertura NEGATIVA vale zero (non è valore, è esposizione: la mostriamo
//    a parte invece di gonfiare il totale, come fanno i modelli AVE classici);
//  - nessun "moltiplicatore PR" arbitrario (i famigerati ×3 dell'AVE).
// ---------------------------------------------------------------------------

/** Impression stimate quando la reach reale non è disponibile. */
/** Views of a news article whose outlet and tier have no figures. */
const NEWS_BASE_IMPRESSIONS = FLAT_NEWS_VIEWS;
const SOCIAL_ENGAGEMENT_MULTIPLIER = 30; // 1 interazione ≈ 30 visualizzazioni
const SOCIAL_MIN_IMPRESSIONS = 200;
/** Fewer own posts than this say too little about how many people see a post for each like. */
const OWN_POSTS_MIN = 5;

/** Rupees per 1,000 views on Indian news sites: about the middle of the ₹80–250 agencies quote for premium display. */
const CPM_NEWS = 165;
/** Rupees per 1,000 views on social, used only until the connected ad accounts have enough data. */
const CPM_SOCIAL_DEFAULT = 100;
const CPM_MIN_IMPRESSIONS = 100_000;

/** Il sentiment pesa: il negativo non produce valore, lo contiamo a parte. */
const SENTIMENT_FACTOR: Record<string, number> = {
  positive: 1, neutral: 0.5, negative: 0,
};

export const EMV_ASSUMPTIONS = {
  newsBaseImpressions: NEWS_BASE_IMPRESSIONS,
  visitsPerVisitor: VISITS_PER_VISITOR,
  socialEngagementMultiplier: SOCIAL_ENGAGEMENT_MULTIPLIER,
  socialMinImpressions: SOCIAL_MIN_IMPRESSIONS,
  cpmNews: CPM_NEWS,
  factorPositive: SENTIMENT_FACTOR.positive,
  factorNeutral: SENTIMENT_FACTOR.neutral,
  factorNegative: SENTIMENT_FACTOR.negative,
};

export type EmvBySource = { source: string; items: number; impressions: number; emv: number };
export type EmvTopItem = {
  id: number; title: string; source: string; date: string;
  sentiment: string | null; impressions: number; emv: number;
};
/** Views for each engagement point (likes + 2 × comments), measured on own posts, whose views Meta reports without ads.
 * `brand` is this brand's handles, `group` every connected handle, and `assumed` the fixed number used without enough posts. */
export type ViewRate = { rate: number; basis: 'brand' | 'group' | 'assumed'; posts: number };
export type InstagramValue = ViewRate & {
  own: { handles: string[]; posts: number; measured: number; likes: number; comments: number; views: number; cost: number };
  others: { posts: number; likes: number; comments: number; views: number; cost: number; atMinimum: number; emv: number };
};
/** How the news articles without a reach of their own were given a potential reach, low and high. */
export type NewsViews = Record<NewsBasis, { articles: number; low: number; high: number }> & { tiers: { tier: number; low: number; high: number }[] };
export type EmvReport = {
  news: NewsViews;
  /** Copies of an article already counted, found by another news source. They are left out. */
  duplicateCopies: number;
  /** The dates chosen at the top of Agilitas Brand Intelligence, or null for the default number of days. */
  period: { start: string; end: string } | null;
  days: number;
  /** Rupees per 1,000 social views. `paid` means it is what the connected ad accounts really pay. */
  socialCpm: { rate: number; paid: boolean };
  /** Instagram: how views are estimated, and the brand's own posts next to those of other people in the same period. */
  instagram: InstagramValue;
  items: number;
  /** Low end: visitors from visits ÷ 5.4. The high end uses visits ÷ 3.7. Only news articles differ between them. */
  impressions: number;
  impressionsHigh: number;
  emv: number;
  emvHigh: number;
  /** Quota di impression con sentiment negativo: esposizione, non valore. */
  negativeImpressions: number;
  negativeItems: number;
  /** Quanti contenuti avevano una reach reale (il resto è stimato). */
  withRealReach: number;
  bySource: EmvBySource[];
  daily: { day: string; emv: number }[];
  top: EmvTopItem[];
};

const TZ = 'Asia/Kolkata';

/**
 * What the connected Meta ad accounts pay for 1,000 views. All rupee accounts are read together, so every
 * brand is valued at the same rate and their figures can be compared.
 */
export async function socialCpm(): Promise<EmvReport['socialCpm']> {
  const db = await getDb();
  const [paid] = await db.select({ spend: sql<number>`coalesce(sum(${adDays.spend}), 0)`.mapWith(Number), impressions: sql<number>`coalesce(sum(${adDays.impressions}), 0)`.mapWith(Number) })
    .from(adDays).innerJoin(ads, eq(ads.adId, adDays.adId)).innerJoin(adAccounts, eq(adAccounts.accountId, ads.accountId))
    .where(eq(adAccounts.currency, 'INR'));
  return paid.spend > 0 && paid.impressions >= CPM_MIN_IMPRESSIONS
    ? { rate: 1000 * paid.spend / paid.impressions, paid: true } : { rate: CPM_SOCIAL_DEFAULT, paid: false };
}

type OwnPost = OwnedInstagramSnapshot['posts'][number];

/** Total views over total engagement, so one unusual post does not decide the number. */
export function viewRate(brand: OwnPost[], group: OwnPost[]): ViewRate {
  const measure = (posts: OwnPost[]) => {
    const read = posts.filter(({ views, likes, comments }) => views && (likes ?? 0) + (comments ?? 0) > 0);
    const points = read.reduce((sum, { likes, comments }) => sum + (likes ?? 0) + 2 * (comments ?? 0), 0);
    return { posts: read.length, rate: points ? read.reduce((sum, { views }) => sum + views!, 0) / points : 0 };
  };
  const [own, all] = [measure(brand), measure(group)];
  if (own.posts >= OWN_POSTS_MIN) return { ...own, basis: 'brand' };
  return all.posts >= OWN_POSTS_MIN ? { ...all, basis: 'group' } : { rate: SOCIAL_ENGAGEMENT_MULTIPLIER, basis: 'assumed', posts: 0 };
}

async function ownInstagram(projectId: number) {
  const brands = await (await getDb()).select().from(projects);
  const read = await Promise.all(brands.map(async (project) => Promise.all((await getOwnedInstagramAccounts(project)).map(async ({ accountId, username }) => ({
    projectId: project.id, accountId, username, posts: (await getOwnedInstagramSnapshot(project.id, accountId))?.posts ?? [] })))));
  const accounts = read.flat();
  const own = accounts.filter((account) => account.projectId === projectId);
  // One handle can be connected to two brands. Its posts count once.
  const unique = [...new Map(accounts.map((account) => [account.accountId, account])).values()];
  const posts = own.flatMap((account) => account.posts);
  return { posts, handles: own.flatMap(({ username }) => username ? [`@${username}`] : []), measured: viewRate(posts, unique.flatMap((account) => account.posts)) };
}

/**
 * SQL condiviso: impression e valore per singola mention, così ogni riga del
 * report è ricalcolabile con le stesse regole (nessuna magia lato applicativo).
 */
function emvExpr(socialRate: number, instagramRate: number, newsViews: Record<number, number> = {}) {
  const newsList = sql.join(NEWS_SOURCES.map((s) => sql`${s}`), sql`, `);
  // I cast espliciti servono: senza, i parametri numerici arrivano come testo
  // e Postgres rifiuta "double precision * text".
  const impressions = sql`
    CASE
      WHEN reach IS NOT NULL AND reach > 0 THEN reach::double precision
      WHEN source IN (${newsList}) THEN coalesce((${JSON.stringify(newsViews)}::jsonb ->> id::text)::double precision, ${NEWS_BASE_IMPRESSIONS}::double precision)
      ELSE GREATEST(${SOCIAL_MIN_IMPRESSIONS}::double precision,
                    engagement_score::double precision * CASE WHEN source = 'instagram' THEN ${instagramRate}::double precision ELSE ${SOCIAL_ENGAGEMENT_MULTIPLIER}::double precision END)
    END`;
  const cpm = sql`CASE WHEN source IN (${newsList})
                       THEN ${CPM_NEWS}::double precision
                       ELSE ${socialRate}::double precision END`;
  const factor = sql`
    CASE coalesce(sentiment, 'neutral')
      WHEN 'positive' THEN ${SENTIMENT_FACTOR.positive}::double precision
      WHEN 'negative' THEN ${SENTIMENT_FACTOR.negative}::double precision
      ELSE ${SENTIMENT_FACTOR.neutral}::double precision
    END`;
  return { impressions, value: sql`(${impressions}) / 1000.0 * (${cpm}) * (${factor})` };
}

export async function emvReport(projectId: number, days = 30): Promise<EmvReport> {
  const db = await getDb();
  const [{ where: covered, filters }, social, instagram, noYoutube] = await Promise.all([loadProjectCoverage(projectId), socialCpm(), ownInstagram(projectId), youtubeAnalysisOff(projectId)]);
  // A rupee value made from YouTube figures needs YouTube's approval first.
  const scope = noYoutube ? sql`${covered} AND source <> 'youtube'` : covered;
  const since = filters?.from ?? new Date(Date.now() - days * 86400_000).toISOString();
  const newsList = sql.join(NEWS_SOURCES.map((s) => sql`${s}`), sql`, `);
  const [newsRows, outlets] = await Promise.all([db.execute(sql`
    SELECT id, kind, community, published_at, title, content, author, source, url, external_id, reach, sentiment FROM mentions
    WHERE ${scope} AND published_at >= ${since}::timestamptz AND source IN (${newsList})
  `), outletList()]);
  type NewsRow = { id: number; kind: string; community: string | null; published_at: string | Date; title: string | null; content: string; author: string | null;
    source: string; url: string | null; external_id: string | null; reach: number | null; sentiment: string | null };
  // One article found by two news sources is one placement: the PR reports group the copies, and so does its value.
  const copies: number[] = [];
  for (const group of coverageDuplicates((newsRows.rows as NewsRow[]).map((row) => ({ row, mention: {
    id: row.id, kind: row.kind as 'article', community: row.community, publishedAt: new Date(row.published_at), title: row.title, content: row.content,
    author: row.author, source: row.source, url: row.url, externalId: row.external_id ?? String(row.id) } })))) {
    const direct = group.filter(({ row }) => row.url && !isNewsWrapper(row.url));
    const keep = direct.find(({ row }) => row.sentiment) ?? direct[0] ?? group.find(({ row }) => row.sentiment) ?? group[0];
    for (const copy of group) if (copy !== keep) copies.push(copy.row.id);
  }
  const counted = sql`${scope} AND NOT (id = ANY(${`{${copies.join(',')}}`}::int[]))`;
  const articles = { rows: (newsRows.rows as NewsRow[]).filter((row) => !copies.includes(row.id) && !(Number(row.reach) > 0)) };
  const table = newsReachTable(outlets);
  const matchOutlet = outletMatcher(outlets);
  const empty = () => ({ articles: 0, low: 0, high: 0 });
  const news: NewsViews = { outlet: empty(), tier: empty(), flat: empty(),
    tiers: [...table.tiers].map(([tier, { low, high }]) => ({ tier, low: Math.round(low), high: Math.round(high) })).sort((a, b) => a.tier - b.tier) };
  const lowById: Record<number, number> = {};
  const highById: Record<number, number> = {};
  for (const article of articles.rows as { id: number; source: string; author: string | null; community: string | null; url: string | null }[]) {
    const { low, high, basis } = table.reachFor(matchOutlet(article.url, publicationName(article))?.key ?? outletKey(article));
    lowById[article.id] = low;
    highById[article.id] = high;
    news[basis].articles++;
    news[basis].low += low;
    news[basis].high += high;
  }
  for (const basis of ['outlet', 'tier', 'flat'] as const) { news[basis].low = Math.round(news[basis].low); news[basis].high = Math.round(news[basis].high); }
  const { impressions, value } = emvExpr(social.rate, instagram.measured.rate, lowById);
  const upper = emvExpr(social.rate, instagram.measured.rate, highById);

  const [tot] = (await db.execute(sql`
    SELECT count(*) AS items,
           coalesce(sum(${impressions}), 0) AS impressions,
           coalesce(sum(${value}), 0) AS emv,
           coalesce(sum(${upper.impressions}), 0) AS impressions_high,
           coalesce(sum(${upper.value}), 0) AS emv_high,
           count(*) FILTER (WHERE reach IS NOT NULL AND reach > 0) AS with_reach,
           count(*) FILTER (WHERE sentiment = 'negative') AS neg_items,
           coalesce(sum(${impressions}) FILTER (WHERE sentiment = 'negative'), 0) AS neg_impressions
    FROM mentions
    WHERE ${counted} AND published_at >= ${since}::timestamptz
  `)).rows as Record<string, number>[];

  const bySource = (await db.execute(sql`
    SELECT source, count(*) AS items,
           coalesce(sum(${impressions}), 0) AS impressions,
           coalesce(sum(${value}), 0) AS emv
    FROM mentions
    WHERE ${counted} AND published_at >= ${since}::timestamptz
    GROUP BY source ORDER BY emv DESC
  `)).rows as Record<string, number | string>[];

  const [others] = (await db.execute(sql`
    SELECT count(*) AS posts, coalesce(sum((engagement->>'likes')::float8), 0) AS likes, coalesce(sum((engagement->>'comments')::float8), 0) AS comments,
           coalesce(sum(${impressions}), 0) AS views, coalesce(sum(${value}), 0) AS emv,
           count(*) FILTER (WHERE coalesce(reach, 0) <= 0 AND engagement_score * ${instagram.measured.rate}::double precision < ${SOCIAL_MIN_IMPRESSIONS}) AS at_minimum
    FROM mentions
    WHERE ${counted} AND published_at >= ${since}::timestamptz AND source = 'instagram'
  `)).rows as Record<string, number>[];
  const own = instagram.posts.filter(({ date }) => date && date >= since && (!filters || date < filters.to));
  const total = (key: 'likes' | 'comments' | 'views') => own.reduce((sum, post) => sum + (post[key] ?? 0), 0);
  const cost = (views: number) => Math.round(views / 1000 * social.rate);

  const daily = (await db.execute(sql`
    SELECT to_char(date_trunc('day', published_at AT TIME ZONE ${TZ}), 'YYYY-MM-DD') AS day,
           coalesce(sum(${value}), 0) AS emv
    FROM mentions
    WHERE ${counted} AND published_at >= ${since}::timestamptz
    GROUP BY 1 ORDER BY 1
  `)).rows as { day: string; emv: number }[];

  const top = (await db.execute(sql`
    SELECT id, coalesce(title, left(content, 120)) AS title, source, sentiment,
           to_char(published_at AT TIME ZONE ${TZ}, 'YYYY-MM-DD') AS date,
           (${impressions}) AS impressions, (${value}) AS emv
    FROM mentions
    WHERE ${counted} AND published_at >= ${since}::timestamptz
    ORDER BY emv DESC LIMIT 12
  `)).rows as Record<string, string | number | null>[];

  return {
    period: filters ? { start: filters.start, end: filters.end } : null,
    days,
    socialCpm: social,
    news,
    duplicateCopies: copies.length,
    instagram: {
      ...instagram.measured,
      own: { handles: instagram.handles, posts: own.length, measured: own.filter(({ views }) => views).length, likes: total('likes'), comments: total('comments'), views: total('views'), cost: cost(total('views')) },
      others: { posts: Number(others.posts), likes: Number(others.likes), comments: Number(others.comments), views: Math.round(Number(others.views)), cost: cost(Number(others.views)), atMinimum: Number(others.at_minimum), emv: Math.round(Number(others.emv)) },
    },
    items: Number(tot?.items ?? 0),
    impressions: Math.round(Number(tot?.impressions ?? 0)),
    emv: Math.round(Number(tot?.emv ?? 0)),
    impressionsHigh: Math.round(Number(tot?.impressions_high ?? 0)),
    emvHigh: Math.round(Number(tot?.emv_high ?? 0)),
    negativeImpressions: Math.round(Number(tot?.neg_impressions ?? 0)),
    negativeItems: Number(tot?.neg_items ?? 0),
    withRealReach: Number(tot?.with_reach ?? 0),
    bySource: bySource.map((r) => ({
      source: String(r.source),
      items: Number(r.items),
      impressions: Math.round(Number(r.impressions)),
      emv: Math.round(Number(r.emv)),
    })),
    daily: daily.map((r) => ({ day: r.day, emv: Math.round(Number(r.emv)) })),
    top: top.map((r) => ({
      id: Number(r.id),
      title: String(r.title ?? ''),
      source: String(r.source),
      date: String(r.date),
      sentiment: r.sentiment === null ? null : String(r.sentiment),
      impressions: Math.round(Number(r.impressions)),
      emv: Math.round(Number(r.emv)),
    })),
  };
}
