import { getAgilitasScope, agilitasMentionWhere } from '@/lib/agilitas-scope-server';
import { and, eq, gte, lt, notInArray, or, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { benchmarkEntities, coverageReviews, mentions, type projects } from '@/lib/db/schema';
import { coverageDuplicates, isNewsWrapper } from '@/lib/brand-events';
import { latestCoverageReview, type CoverageReview } from '@/lib/coverage-decision';
import { compiledQueryCondition, mentionMarketWhere, one8Lead, projectCoverage, type One8Lead } from '@/lib/one8-coverage';
import { hostname, outletMatcher } from '@/lib/outlet-match';
import { outletList } from '@/lib/outlets';
import { fold } from '@/lib/query-plan';

const DAY = 86_400_000;
const dateInIndia = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });
const wireNames = /\b(?:pr\s*newswire|business\s*wire(?:\s+india)?|globe\s*newswire|access\s*newswire|ein\s*presswire|newsfile\s+corp)\b/i;
const wireHosts = ['prnewswire.com', 'businesswire.com', 'businesswireindia.com', 'globenewswire.com', 'accessnewswire.com', 'einpresswire.com', 'newsfilecorp.com', 'prfeed.in'];
export const nonEditorialSources = ['arxiv', 'sec-edgar', 'podcastindex'];


export function isPressRelease(mention: Parameters<typeof publicationName>[0], review?: CoverageReview | null) {
  if (review?.classification) return review.classification === 'release';
  const host = hostname(mention.url);
  return wireHosts.some((domain) => host === domain || host.endsWith(`.${domain}`))
    || wireNames.test(publicationName(mention));
}

type PublicationIdentity = { author: string | null; community: string | null; url: string | null; source: string };

function publicationLabel(mention: PublicationIdentity) {
  // NewsData stores the outlet as author and the byline as community.
  const label = (mention.source === 'newsdata' ? mention.author : mention.community)?.trim();
  // Some feeds send the site address as the name.
  return label && (hostname(label) || label);
}

export function publicationName(mention: PublicationIdentity) {
  const host = hostname(mention.url);
  return publicationLabel(mention) || (host === 'news.google.com' ? '' : host) || 'Unknown publication';
}

function sentimentOf(value: string | null): 'positive' | 'negative' | 'neutral' | 'unclassified' {
  switch (value?.toLowerCase()) {
    case 'positive': case 'positivo': return 'positive';
    case 'negative': case 'negativo': return 'negative';
    case 'neutral': case 'neutro': return 'neutral';
    default: return 'unclassified';
  }
}

export async function prIntelligence(project: typeof projects.$inferSelect, days: 7 | 30 | 45, country?: string, now = new Date()) {
  const db = await getDb();
  const filters = await getAgilitasScope();
  const scope = projectCoverage(project, filters?.market);
  const until = filters ? new Date(filters.to) : now;
  const since = filters ? new Date(filters.from) : new Date(now.getTime() - days * DAY);
  const previousSince = filters ? new Date(filters.previousFrom) : new Date(since.getTime() - days * DAY);
  const entities = await db.select().from(benchmarkEntities).where(eq(benchmarkEntities.projectId, project.id));
  const brand = scope.one8 ? 'one8' : entities.find((entity) => entity.isOwnBrand)?.name ?? project.name;
  const competitors = entities.filter((entity) => !entity.isOwnBrand && fold(entity.name) !== fold(brand));
  const competitorMatches = competitors.map((entity) => {
    const concepts = new Set(project.queryPlan?.concepts.filter((concept) => concept.role === 'competitor'
      && fold(concept.label) === fold(entity.name)).map(({ id }) => id));
    const ids = new Set(project.queryPlan?.queries.filter((query) => query.kind === 'competitor'
      && query.all.some((id) => concepts.has(id))).map(({ id }) => id));
    const clauses = scope.queries.filter(({ id }) => ids.has(id)).map(compiledQueryCondition);
    if (ids.size) return or(...clauses) ?? sql`false`;
    return entity.keywords.length ? compiledQueryCondition({
      id: `benchmark-${entity.id}`, name: entity.name, anchor: entity.keywords, groups: [], exclude: [],
    }) : sql`false`;
  });
  const ownMatch = scope.revision || project.mode !== 'listening' || !project.keywords.length ? scope.where : and(
    scope.where, compiledQueryCondition({ id: 'legacy', name: brand, anchor: project.keywords,
      groups: project.allTerms.map((term) => [term]), exclude: project.excludeTerms }),
  )!;
  const competitorFlags = competitorMatches.length ? sql`jsonb_build_array(${sql.join(competitorMatches, sql`, `)})` : sql`'[]'::jsonb`;
  const base = and(eq(mentions.projectId, project.id), eq(mentions.kind, 'article'), notInArray(mentions.source, nonEditorialSources),
    gte(mentions.publishedAt, previousSince), lt(mentions.publishedAt, until), agilitasMentionWhere(filters, 'source'),
    // Competitors are read in the same market as the brand, so the share of voice compares like with like.
    mentionMarketWhere(project, filters?.market));
  const rows = await db.select({
    mention: {
      id: mentions.id, source: mentions.source, kind: mentions.kind, externalId: mentions.externalId,
      title: mentions.title, content: mentions.content, author: mentions.author, community: mentions.community,
      url: mentions.url, publishedAt: mentions.publishedAt, sentiment: mentions.sentiment, topics: mentions.topics,
      country: mentions.country, reach: mentions.reach,
      articleText: project.keyMessages.length ? mentions.articleText : sql<string | null>`null`,
    },
    own: sql<boolean>`${ownMatch}`,
    competitorFlags: sql<boolean[]>`${competitorFlags}`,
    lead: scope.one8 ? one8Lead : sql<One8Lead>`'unclear'`,
    review: coverageReviews,
  }).from(mentions).leftJoin(coverageReviews, eq(coverageReviews.mentionId, mentions.id))
    .where(and(base, or(ownMatch, ...competitorMatches)));

  const listed = await outletList();
  const rated = new Map(listed.map((outlet) => [outlet.key, outlet]));
  const matchOutlet = outletMatcher(listed);
  const coverage = coverageDuplicates(rows).flatMap((copies) => {
    const review = latestCoverageReview(copies);
    if (review?.decision === 'excluded') return [];
    const entry = copies.find(({ mention }) => mention.url && !isNewsWrapper(mention.url)) ?? copies[0];
    const own = copies.some((copy) => copy.own);
    const publication = publicationLabel(entry.mention)
      || copies.map(({ mention }) => publicationLabel(mention)).find(Boolean) || publicationName(entry.mention);
    return [{
      ...entry, own, review, publication, lead: entry.own ? entry.lead : copies.find((copy) => copy.own)?.lead ?? entry.lead, mention: {
        ...entry.mention,
        sentiment: (own ? copies.filter((copy) => copy.own) : copies).find(({ mention }) => sentimentOf(mention.sentiment) !== 'unclassified')?.mention.sentiment ?? null,
        topics: [...new Set(copies.flatMap(({ mention }) => mention.topics ?? []))],
        country: entry.mention.country || copies.find(({ mention }) => mention.country)?.mention.country || null,
        reach: entry.mention.reach ?? copies.find(({ mention }) => mention.reach !== null)?.mention.reach ?? null,
        articleText: entry.mention.articleText || copies.find(({ mention }) => mention.articleText)?.mention.articleText || null,
      },
      release: copies.some(({ mention }) => isPressRelease(mention, review)),
      competitorFlags: competitors.map((_, index) => copies.some((copy) => copy.competitorFlags[index])),
    }];
  });
  const countries = [...new Set(coverage.map(({ mention }) => mention.country ?? 'unknown'))].sort();
  const scoped = country ? coverage.filter(({ mention }) => (mention.country ?? 'unknown') === country) : coverage;
  const current = scoped.filter(({ mention }) => mention.publishedAt >= since);
  const previous = scoped.filter(({ mention }) => mention.publishedAt < since);
  const ownCurrent = current.filter(({ own, release }) => own && !release);
  const ownPrevious = previous.filter(({ own, release }) => own && !release);
  const releases = current.filter(({ own, release }) => own && release);
  const sentiment = { positive: 0, neutral: 0, negative: 0, unclassified: 0 };
  const prominence = { headline: 0, substantial: 0, passing: 0, unclassified: 0 };
  // The articles behind each figure, keyed like `sentiment:positive` or `publication:mint`.
  const ids: Record<string, number[]> = {};
  const lead = { kohli: 0, brand: 0, unclear: 0 };
  const outlets = new Map<string, { key: string; name: string; tier: number | null; count: number; positive: number; negative: number }>();
  const daily = new Map<string, number>();
  const topics = new Map<string, { name: string; current: number; previous: number }>();
  for (const [window, articles] of [['current', ownCurrent], ['previous', ownPrevious]] as const) {
    for (const { mention, publication, lead: attribution, review } of articles) {
      // Articles from one site are one outlet, whatever name each feed gives it.
      const listedOutlet = matchOutlet(mention.url, publication);
      const name = listedOutlet?.name ?? publication;
      const normalizedTopics = new Set((mention.topics ?? []).map((topic) => topic.trim().toLowerCase()).filter(Boolean));
      for (const topic of normalizedTopics) {
        const metric = topics.get(topic) ?? { name: topic, current: 0, previous: 0 };
        metric[window]++;
        topics.set(topic, metric);
      }
      if (window === 'previous') continue;
      const tone = sentimentOf(mention.sentiment);
      sentiment[tone]++;
      prominence[review?.prominence ?? 'unclassified']++;
      lead[attribution]++;
      const day = dateInIndia.format(mention.publishedAt);
      daily.set(day, (daily.get(day) ?? 0) + 1);
      const key = listedOutlet?.key ?? fold(name);
      for (const group of [`sentiment:${tone}`, `prominence:${review?.prominence ?? 'unclassified'}`, `lead:${attribution}`, `publication:${key}`, `publication:${key}:${tone}`, `tier:${rated.get(key)?.tier ?? 'none'}`,
        ...[...normalizedTopics].map((topic) => `topic:${topic}`)]) (ids[group] ??= []).push(mention.id);
      const outlet = outlets.get(key) ?? { key, name, tier: rated.get(key)?.tier ?? null, count: 0, positive: 0, negative: 0 };
      outlet.count++;
      if (tone === 'positive' || tone === 'negative') outlet[tone]++;
      outlets.set(key, outlet);
    }
  }
  const benchmark = [{ name: brand, own: true, ids: ownCurrent.map(({ mention }) => mention.id), current: ownCurrent.length, previous: ownPrevious.length },
    ...competitors.map(({ name }, index) => ({
      name, own: false,
      ids: current.filter(({ release, competitorFlags }) => !release && competitorFlags[index]).map(({ mention }) => mention.id),
      current: current.filter(({ release, competitorFlags }) => !release && competitorFlags[index]).length,
      previous: previous.filter(({ release, competitorFlags }) => !release && competitorFlags[index]).length,
    }))];
  const citations = benchmark.reduce((sum, row) => sum + row.current, 0);
  const messageMatches = project.keyMessages.map(({ id, text, terms }) => {
    const phrases = (terms.length ? terms : [text]).map((term) => fold(term.trim())).filter(Boolean);
    const matches = ownCurrent.filter(({ mention }) => {
      const evidence = fold(`${mention.title ?? ''} ${mention.content} ${mention.articleText ?? ''}`);
      return phrases.some((phrase) => evidence.includes(phrase));
    });
    return { id, text, matched: matches.length, ids: matches.map(({ mention }) => mention.id) };
  });
  const known = [...outlets.keys()].flatMap((key) => rated.get(key) ?? []);
  const measured = known.flatMap(({ audience }) => audience === null ? [] : [audience]);
  const reach = ownCurrent.flatMap(({ mention }) => mention.reach === null ? [] : [mention.reach]);
  return {
    brand, one8: scope.one8, lead, days, country, countries, since, previousSince, now,
    total: ownCurrent.length, previous: ownPrevious.length, ids, releases: releases.length, sentiment, prominence,
    priority: ownCurrent.filter(({ review }) => review?.priority).length,
    reach: { available: reach.length, sum: reach.reduce((sum, n) => sum + n, 0) },
    tiers: ([1, 2, 3, 'none'] as const).map((tier) => ({ tier, count: ids[`tier:${tier}`]?.length ?? 0, ids: ids[`tier:${tier}`] ?? [] })),
    outletAudience: { outlets: measured.length, of: outlets.size, sum: measured.reduce((sum, n) => sum + n, 0) },
    publications: [...outlets.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    daily: Array.from({ length: days + 1 }, (_, i) => dateInIndia.format(new Date(since.getTime() + i * DAY)))
      .map((day) => ({ day, source: 'Editorial articles', n: daily.get(day) ?? 0 })),
    topics: [...topics.values()].filter(({ current }) => current > 0)
      .sort((a, b) => (b.current - b.previous) - (a.current - a.previous) || b.current - a.current).slice(0, 10),
    benchmark: benchmark.map((row) => ({ ...row, share: competitors.length && citations ? 100 * row.current / citations : null })),
    messageMatches,
    articles: current.filter(({ own }) => own).sort((a, b) => b.mention.publishedAt.getTime() - a.mention.publishedAt.getTime())
      .slice(0, 25).map(({ mention, release, publication }) => ({
        id: mention.id, title: mention.title || mention.content.slice(0, 140), url: hostname(mention.url) ? mention.url : null,
        date: mention.publishedAt, publication, tone: sentimentOf(mention.sentiment), release,
      })),
  };
}
