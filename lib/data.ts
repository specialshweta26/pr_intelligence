import { and, desc, eq, gte, ilike, inArray, isNotNull, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import { cookies } from 'next/headers';
import { getDb, getMeta } from '@/lib/db';
import {
  apiUsage, benchmarkEntities, briefs, coverageReviews, mentions, projects, stories,
} from '@/lib/db/schema';
import { NEWS_SOURCES, SOURCE_CATEGORY } from '@/lib/connectors';
import { getCurrentUser, isAdmin } from '@/lib/auth';
import { compiledQueryCondition, firstCopyWhere, loadProjectCoverage, one8Lead, type One8Lead } from '@/lib/one8-coverage';
import { groupBrandEvents } from '@/lib/brand-events';
import { getAgilitasScope, agilitasMentionWhere } from '@/lib/agilitas-scope-server';
import { alertScope } from '@/lib/alerts';

/** Normalizza un valore sentiment (incl. legacy IT) a una delle 3 etichette EN. */
export function normSentimentValue(s: string | null): 'positive' | 'neutral' | 'negative' {
  switch ((s ?? '').toLowerCase()) {
    case 'positive': case 'positivo': return 'positive';
    case 'negative': case 'negativo': return 'negative';
    default: return 'neutral';
  }
}

/** Progetti visibili all'utente corrente: i propri + quelli condivisi (admin: tutti). */
export async function getProjects() {
  const db = await getDb();
  const user = await getCurrentUser();
  if (!user) return [];
  if (isAdmin(user)) return db.select().from(projects).orderBy(projects.id);
  const cond = or(eq(projects.ownerId, user.id), eq(projects.visibility, 'shared'));
  return db.select().from(projects).where(cond).orderBy(projects.id);
}

/** Progetto attivo: dal cookie sr_project (se accessibile), altrimenti il primo. */
export async function getCurrentProject() {
  const all = await getProjects();
  const cookieStore = await cookies();
  const requested = (await getAgilitasScope())?.brand;
  const wanted = requested ?? Number(cookieStore.get('sr_project')?.value);
  return all.find((p) => p.id === wanted) ?? (requested ? null : all[0] ?? null);
}

export async function getLastIngestAt(): Promise<Date | null> {
  const iso = await getMeta<string>('last_ingest_at');
  return iso ? new Date(iso) : null;
}

// ---------------------------------------------------------------------------

export async function dashboardData(projectId: number) {
  const db = await getDb();
  const d7 = new Date(Date.now() - 7 * 86400_000);
  const d14 = new Date(Date.now() - 14 * 86400_000);
  const { where: scope, updatedAt, filters } = await loadProjectCoverage(projectId);

  const [kpi] = await db.select({
    total7: sql<number>`count(*)`,
    avgSentiment: sql<number | null>`avg(${mentions.sentimentScore})`,
    sources: sql<number>`count(DISTINCT ${mentions.source})`,
  }).from(mentions)
    .where(and(scope, filters ? undefined : gte(mentions.publishedAt, d7)));

  const volumeByDay = await db.execute(sql`
    SELECT to_char(date_trunc('day', published_at ${filters ? sql`at time zone 'Asia/Kolkata'` : sql``}), 'YYYY-MM-DD') AS day, source, count(*) AS n
    FROM mentions
    WHERE ${scope} ${filters ? sql`` : sql`AND published_at >= ${d14.toISOString()}::timestamptz`}
    GROUP BY 1, 2 ORDER BY 1
  `);

  const sentimentDistRaw = await db.select({
    sentiment: mentions.sentiment, n: sql<number>`count(*)`,
  }).from(mentions)
    .where(and(scope, filters ? undefined : gte(mentions.publishedAt, d7), isNotNull(mentions.sentiment)))
    .groupBy(mentions.sentiment);

  // Fold every value (incl. legacy Italian: positivo/neutro/negativo) into the
  // three canonical English buckets so the donut never splits into duplicates.
  const sentimentBuckets = new Map<string, number>();
  for (const r of sentimentDistRaw) {
    const key = normSentimentValue(r.sentiment);
    sentimentBuckets.set(key, (sentimentBuckets.get(key) ?? 0) + Number(r.n));
  }
  const sentimentDist = [...sentimentBuckets.entries()].map(([sentiment, n]) => ({ sentiment, n }));

  const topTopics = await db.execute(sql`
    SELECT t AS topic, count(*) AS n
    FROM mentions, jsonb_array_elements_text(topics) AS t
    WHERE ${scope} ${filters ? sql`` : sql`AND published_at >= ${d7.toISOString()}::timestamptz`}
    GROUP BY t ORDER BY n DESC LIMIT 14
  `);

  const latest = await db.select().from(mentions)
    .where(scope)
    .orderBy(desc(mentions.publishedAt)).limit(6);

  const [latestBrief] = await db.select().from(briefs)
    .where(and(eq(briefs.projectId, projectId), updatedAt ? gte(briefs.createdAt, new Date(updatedAt)) : undefined))
    .orderBy(desc(briefs.briefDate)).limit(1);

  return {
    kpi: {
      total7: Number(kpi.total7),
      avgSentiment: kpi.avgSentiment === null ? null : Number(kpi.avgSentiment),
      sources: Number(kpi.sources),
    },
    volumeByDay: volumeByDay.rows as { day: string; source: string; n: number }[],
    sentimentDist: sentimentDist.map((r) => ({ sentiment: r.sentiment ?? 'pending', n: Number(r.n) })),
    topTopics: topTopics.rows as { topic: string; n: number }[],
    latest,
    latestBrief: latestBrief ?? null,
  };
}

// ---------------------------------------------------------------------------

export type ListeningFilters = {
  source?: string; sentiment?: string; language?: string; q?: string; days?: number; page?: number;
  country?: string; topic?: string; community?: string;
  /** Ricerca semantica: termini espansi dall'AI, cercati in OR */
  semanticTerms?: string[];
  /** Solo contenuti con rilevanza AI >= N stelle */
  minRelevance?: number;
  /** Filtra per autore (handle o nome) */
  author?: string;
  /** Filtra per un insieme di autori (handle o nome), in OR */
  authors?: string[];
  /** Mostra solo un insieme preciso di mention (es. i post di una narrazione) */
  ids?: number[];
  /** Articles, social posts or YouTube videos, as the evidence explorer splits them. Videos are stored as posts. */
  kind?: 'article' | 'post' | 'video';
  /** Solo le menzioni trovate da una query del piano d'ascolto. */
  queryId?: string;
  allCoverage?: boolean;
  one8Scope?: 'coverage' | One8Lead;
  events?: boolean;
  eventId?: number;
  /** Literal keywords in the title or content, in OR: what an entity's figures count. */
  keywords?: string[];
  emotion?: string;
  sortBy?: 'data' | 'engagement' | 'rilevanza';
};

const kindWhere = (kind: NonNullable<ListeningFilters['kind']>) => kind === 'article' ? eq(mentions.kind, 'article')
  : and(eq(mentions.kind, 'post'), kind === 'video' ? eq(mentions.source, 'youtube') : ne(mentions.source, 'youtube'))!;

function listeningWhere(projectId: number, scope: Awaited<ReturnType<typeof loadProjectCoverage>>, f: ListeningFilters) {
  const query = scope.queries.find((entry) => entry.id === f.queryId);
  const inScope = f.one8Scope || (!f.queryId && !f.allCoverage);
  const conds: SQL[] = [inScope ? scope.where : and(eq(mentions.projectId, projectId), agilitasMentionWhere(scope.filters))!];
  if (f.queryId) conds.push(query ? compiledQueryCondition(query) : sql`false`);
  if (f.source && !scope.filters?.source) conds.push(eq(mentions.source, f.source));
  if (f.sentiment) conds.push(eq(mentions.sentiment, f.sentiment));
  if (f.language) conds.push(eq(mentions.language, f.language));
  if (f.country === 'unknown') conds.push(or(isNull(mentions.country), eq(mentions.country, ''))!);
  else if (f.country) conds.push(eq(mentions.country, f.country));
  if (f.days && !scope.filters) conds.push(gte(mentions.publishedAt, new Date(Date.now() - f.days * 86400_000)));
  if (f.emotion) conds.push(sql`lower(${mentions.emotion}) = ${f.emotion}`);
  if (f.keywords?.length) conds.push(or(...f.keywords.flatMap((k) => [ilike(mentions.content, `%${k}%`), ilike(mentions.title, `%${k}%`)]))!);
  if (f.kind) {
    conds.push(kindWhere(f.kind));
    // One type at a time is counted as the evidence explorer counts it: copies of one link are one item.
    if (!f.ids?.length && !f.events) conds.push(firstCopyWhere(inScope ? scope.matching : eq(mentions.projectId, projectId)));
  }
  if (f.community) conds.push(sql`trim(${mentions.community}) = trim(${f.community}::text)`);
  if (f.topic) conds.push(sql`exists (select 1 from jsonb_array_elements_text(${mentions.topics}) as label(value)
    where lower(trim(label.value)) = lower(trim(${f.topic}::text)))`);
  // La ricerca guarda anche DENTRO l'articolo, non solo titolo e sommario:
  // altrimenti un pezzo che parla di te dalla seconda riga in poi resta invisibile.
  if (f.semanticTerms?.length) {
    const c = or(...f.semanticTerms.flatMap((t) => [
      ilike(mentions.content, `%${t}%`), ilike(mentions.title, `%${t}%`),
      ilike(mentions.articleText, `%${t}%`),
    ]));
    if (c) conds.push(c);
  } else if (f.q) {
    const c = or(
      ilike(mentions.content, `%${f.q}%`), ilike(mentions.title, `%${f.q}%`),
      ilike(mentions.articleText, `%${f.q}%`),
    );
    if (c) conds.push(c);
  }
  if (f.minRelevance) conds.push(gte(mentions.relevance, f.minRelevance));
  if (f.author) {
    const c = or(ilike(mentions.author, f.author), ilike(mentions.authorHandle, f.author));
    if (c) conds.push(c);
  }
  if (f.authors?.length) {
    const c = or(...f.authors.flatMap((a) => [
      ilike(mentions.author, a), ilike(mentions.authorHandle, a),
    ]));
    if (c) conds.push(c);
  }
  if (f.ids?.length) conds.push(inArray(mentions.id, f.ids));
  if (f.one8Scope && f.one8Scope !== 'coverage') {
    conds.push(eq(mentions.kind, 'article'), sql`${one8Lead} = ${f.one8Scope}`);
  }
  return and(...conds);
}

export async function getBrandEvents(projectId: number, filters: ListeningFilters = {}) {
  const db = await getDb();
  const scope = await loadProjectCoverage(projectId);
  const selected = scope.queries.find((query) => query.id === filters.queryId);
  const one8 = scope.one8 && !filters.allCoverage && (!filters.queryId || Boolean(selected?.exactOne8));
  const subjectTerms = (selected ? [selected] : scope.active).flatMap(({ anchor }) => anchor);
  const corpus = { days: 90, queryId: filters.queryId, allCoverage: filters.allCoverage };
  const corpusScope = { ...scope, where: scope.baseWhere, filters: null };
  const [rows, visible] = await Promise.all([
    db.select({ mention: mentions, review: coverageReviews, lead: one8 ? one8Lead : sql<One8Lead>`'unclear'` }).from(mentions)
      .leftJoin(coverageReviews, eq(coverageReviews.mentionId, mentions.id))
      .where(listeningWhere(projectId, corpusScope, corpus)),
    db.select({ id: mentions.id }).from(mentions)
      .where(listeningWhere(projectId, scope, { ...filters, days: Math.min(filters.days || 90, 90) })),
  ]);
  const events = groupBrandEvents(rows, { one8, subjectTerms, visibleIds: new Set(visible.map(({ id }) => id)) });
  if (filters.sortBy === 'engagement') {
    events.sort((a, b) => b.interactions - a.interactions);
  } else if (filters.sortBy === 'rilevanza') {
    events.sort((a, b) => Math.max(...b.items.map(({ mention }) => mention.relevance ?? 0))
      - Math.max(...a.items.map(({ mention }) => mention.relevance ?? 0)));
  }
  return events;
}

const socialSources = Object.keys(SOURCE_CATEGORY).filter((source) =>
  SOURCE_CATEGORY[source] === 'social' || SOURCE_CATEGORY[source] === 'video');

function reportedMetric(metric: 'likes' | 'comments' | 'shares' | 'views') {
  return sql`case when jsonb_typeof(${mentions.engagement} -> ${metric}::text) = 'number'
    then (${mentions.engagement} ->> ${metric}::text)::numeric end`;
}

export async function listeningChannels(projectId: number, filters: ListeningFilters) {
  const scope = await loadProjectCoverage(projectId);
  const db = await getDb();
  const likes = reportedMetric('likes');
  const comments = reportedMetric('comments');
  const shares = reportedMetric('shares');
  const views = reportedMetric('views');
  const sentiment = sql`lower(${mentions.sentiment})`;
  const where = listeningWhere(projectId, scope, { ...filters, source: undefined });

  return db.select({
    source: mentions.source,
    posts: sql<number>`count(*)`.mapWith(Number),
    measured: sql<number>`count(*) filter (where ${likes} is not null or ${comments} is not null or ${shares} is not null)`.mapWith(Number),
    likes: sql<number | null>`sum(${likes})`.mapWith(Number),
    comments: sql<number | null>`sum(${comments})`.mapWith(Number),
    shares: sql<number | null>`sum(${shares})`.mapWith(Number),
    views: sql<number | null>`sum(${views})`.mapWith(Number),
    positive: sql<number>`count(*) filter (where ${sentiment} in ('positive', 'positivo'))`.mapWith(Number),
    neutral: sql<number>`count(*) filter (where ${sentiment} in ('neutral', 'neutro'))`.mapWith(Number),
    negative: sql<number>`count(*) filter (where ${sentiment} in ('negative', 'negativo'))`.mapWith(Number),
  }).from(mentions).where(and(where, eq(mentions.kind, 'post'), inArray(mentions.source, socialSources)))
    .groupBy(mentions.source).orderBy(desc(sql`count(*)`), mentions.source);
}

export async function listeningData(projectId: number, f: ListeningFilters) {
  const db = await getDb();
  const pageSize = 40;
  const page = Math.max(1, f.page ?? 1);
  const scope = await loadProjectCoverage(projectId);
  const where = listeningWhere(projectId, scope, f);
  const facets = listeningWhere(projectId, scope, {
    one8Scope: f.one8Scope, allCoverage: f.allCoverage, queryId: f.queryId,
  });

  const languages = await db.select({ language: mentions.language, n: sql<number>`count(*)` })
    .from(mentions)
    .where(and(facets, isNotNull(mentions.language)))
    .groupBy(mentions.language).orderBy(desc(sql`count(*)`)).limit(12);
  const countries = await db.select({ country: sql<string>`coalesce(nullif(${mentions.country}, ''), 'unknown')` })
    .from(mentions).where(facets).groupBy(sql`1`).orderBy(desc(sql`count(*)`));

  if (f.events) {
    const allGroups = await getBrandEvents(projectId, f);
    const groups = f.eventId ? allGroups.filter(({ id }) => id === f.eventId) : allGroups;
    const events = groups.slice((page - 1) * pageSize, page * pageSize);
    const rows = events.flatMap(({ items }) => items.map(({ mention }) => mention));
    const itemTotal = groups.reduce((total, event) => total + event.items.length, 0);
    return { rows, events, itemTotal, total: groups.length, page, pageSize, languages, countries };
  }

  const orderBy = f.sortBy === 'engagement'
    ? [desc(mentions.engagementScore), desc(mentions.publishedAt)]
    : f.sortBy === 'rilevanza'
      ? [sql`${mentions.relevance} DESC NULLS LAST`, desc(mentions.publishedAt)]
      : [desc(mentions.publishedAt)];

  const [count] = await db.select({ n: sql<number>`count(*)` }).from(mentions).where(where);
  const rows = await db.select().from(mentions).where(where)
    .orderBy(...orderBy)
    .limit(pageSize).offset((page - 1) * pageSize);

  return { rows, total: Number(count.n), page, pageSize, languages, countries, events: null, itemTotal: null };
}

// ---------------------------------------------------------------------------

export async function mediaData(projectId: number) {
  const db = await getDb();
  const { where: scope, revision, filters } = await loadProjectCoverage(projectId);
  const d7 = new Date(Date.now() - 7 * 86400_000);

  const storyList = await db.select().from(stories)
    .where(and(eq(stories.projectId, projectId), filters ? undefined : gte(stories.createdAt, d7), revision ? sql`
      exists (select 1 from mentions where ${mentions.storyId} = ${stories.id} and ${scope})
      ${filters ? sql`` : sql`and not exists (select 1 from mentions where ${mentions.storyId} = ${stories.id} and not (${scope}))`}
    ` : undefined))
    .orderBy(desc(stories.createdAt)).limit(20);

  const storyMentions = storyList.length
    ? await db.select().from(mentions)
      .where(and(scope, inArray(mentions.storyId, storyList.map((s) => s.id))))
      .orderBy(desc(mentions.publishedAt))
    : [];

  const news = await db.select().from(mentions)
    .where(and(
      scope,
      inArray(mentions.source, NEWS_SOURCES),
      filters ? undefined : gte(mentions.publishedAt, d7),
    ))
    .orderBy(desc(mentions.publishedAt)).limit(60);

  const topOutlets = await db.select({ community: mentions.community, n: sql<number>`count(*)` })
    .from(mentions)
    .where(and(
      scope,
      inArray(mentions.source, NEWS_SOURCES),
      filters ? undefined : gte(mentions.publishedAt, d7),
      isNotNull(mentions.community),
    ))
    .groupBy(mentions.community).orderBy(desc(sql`count(*)`)).limit(10);

  return { stories: storyList, storyMentions, news, topOutlets };
}

// ---------------------------------------------------------------------------

export async function benchmarkData(projectId: number) {
  const db = await getDb();
  const entities = await db.select().from(benchmarkEntities)
    .where(eq(benchmarkEntities.projectId, projectId));
  const d14 = new Date(Date.now() - 14 * 86400_000);

  const filters = await getAgilitasScope();
  const results = [];
  for (const entity of entities) {
    if (entity.keywords.length === 0) continue;
    const match = or(...entity.keywords.flatMap((k) => [
      ilike(mentions.content, `%${k}%`), ilike(mentions.title, `%${k}%`),
    ]));
    const where = and(eq(mentions.projectId, projectId), filters ? agilitasMentionWhere(filters) : gte(mentions.publishedAt, d14), match);

    const [agg] = await db.select({
      n: sql<number>`count(*)`,
      avgSentiment: sql<number | null>`avg(${mentions.sentimentScore})`,
    }).from(mentions).where(where);

    const byDay = await db.select({
      day: sql<string>`to_char(date_trunc('day', ${mentions.publishedAt} ${filters ? sql`at time zone 'Asia/Kolkata'` : sql``}), 'YYYY-MM-DD')`,
      n: sql<number>`count(*)`,
    }).from(mentions).where(where).groupBy(sql`1`).orderBy(sql`1`);

    results.push({
      entity,
      total: Number(agg.n),
      avgSentiment: agg.avgSentiment === null ? null : Number(agg.avgSentiment),
      byDay: byDay.map((r) => ({ day: r.day, n: Number(r.n) })),
    });
  }
  return results;
}

// ---------------------------------------------------------------------------

export async function audienceData(projectId: number) {
  const db = await getDb();
  const d14 = new Date(Date.now() - 14 * 86400_000);
  const { where: scope, filters } = await loadProjectCoverage(projectId);
  const base = and(scope, filters ? undefined : gte(mentions.publishedAt, d14));

  const communities = await db.select({
    community: mentions.community, source: mentions.source,
    n: sql<number>`count(*)`,
    avgSentiment: sql<number | null>`avg(${mentions.sentimentScore})`,
  }).from(mentions)
    .where(and(base, isNotNull(mentions.community)))
    .groupBy(mentions.community, mentions.source)
    .orderBy(desc(sql`count(*)`)).limit(15);

  const languages = await db.select({ language: mentions.language, n: sql<number>`count(*)` })
    .from(mentions)
    .where(and(base, isNotNull(mentions.language)))
    .groupBy(mentions.language).orderBy(desc(sql`count(*)`)).limit(10);

  const authors = await db.select({
    author: mentions.author, authorHandle: mentions.authorHandle, source: mentions.source,
    n: sql<number>`count(*)`,
    engagement: sql<number>`sum(${mentions.engagementScore})`,
  }).from(mentions)
    .where(and(base, isNotNull(mentions.author), sql`${mentions.source} NOT IN ('googlenews','gdelt')`))
    .groupBy(mentions.author, mentions.authorHandle, mentions.source)
    .orderBy(desc(sql`sum(${mentions.engagementScore})`)).limit(15);

  const topicsByCommunity = await db.execute(sql`
    SELECT community, source, topic, count(*) AS n
    FROM mentions CROSS JOIN LATERAL (
      SELECT distinct lower(trim(value)) AS topic FROM jsonb_array_elements_text(topics)
      WHERE nullif(trim(value), '') IS NOT NULL
    ) AS labels
    WHERE ${base} AND community IS NOT NULL
    GROUP BY community, source, topic ORDER BY n DESC, topic, community, source LIMIT 30
  `);

  return {
    communities: communities.map((c) => ({
      ...c, n: Number(c.n),
      avgSentiment: c.avgSentiment === null ? null : Number(c.avgSentiment),
    })),
    languages: languages.map((l) => ({ language: l.language ?? '?', n: Number(l.n) })),
    authors: authors.map((a) => ({ ...a, n: Number(a.n), engagement: Number(a.engagement) })),
    topicsByCommunity: topicsByCommunity.rows as { community: string; source: string; topic: string; n: number }[],
  };
}

// ---------------------------------------------------------------------------

export async function contentData(projectId: number) {
  const db = await getDb();
  const { where: scope, filters } = await loadProjectCoverage(projectId);
  const d7 = new Date(Date.now() - 7 * 86400_000);
  const rows = await db.select().from(mentions)
    .where(and(
      scope,
      filters ? undefined : gte(mentions.publishedAt, d7),
      sql`${mentions.engagementScore} > 0`,
    ))
    .orderBy(desc(mentions.engagementScore)).limit(60);

  // Percentile di engagement calcolato per fonte (normalizza tra piattaforme)
  const bySource = new Map<string, number[]>();
  for (const r of rows) {
    if (!bySource.has(r.source)) bySource.set(r.source, []);
    bySource.get(r.source)!.push(r.engagementScore);
  }
  return rows.map((r) => {
    const scores = bySource.get(r.source)!;
    const below = scores.filter((s) => s < r.engagementScore).length;
    return { ...r, percentile: Math.round((below / Math.max(1, scores.length - 1)) * 100) };
  });
}

// ---------------------------------------------------------------------------

export async function briefList(projectId: number) {
  const [db, scope] = await Promise.all([getDb(), getAgilitasScope()]);
  return db.select().from(briefs)
    .where(and(eq(briefs.projectId, projectId),
      scope ? sql`${briefs.briefDate} between ${scope.start} and ${scope.end}` : undefined,
      scope?.source ? sql`false` : undefined))
    .orderBy(desc(briefs.briefDate)).limit(30);
}

export async function monthCost() {
  const db = await getDb();
  const start = new Date();
  start.setDate(1); start.setHours(0, 0, 0, 0);
  const [row] = await db.select({
    cost: sql<number | null>`sum(${apiUsage.costUsd})`,
    calls: sql<number>`count(*)`,
    inTok: sql<number | null>`sum(${apiUsage.inputTokens})`,
    outTok: sql<number | null>`sum(${apiUsage.outputTokens})`,
  }).from(apiUsage).where(gte(apiUsage.ts, start));
  const byPurpose = await db.select({
    purpose: apiUsage.purpose,
    cost: sql<number | null>`sum(${apiUsage.costUsd})`,
    calls: sql<number>`count(*)`,
  }).from(apiUsage).where(gte(apiUsage.ts, start)).groupBy(apiUsage.purpose);
  return {
    cost: Number(row.cost ?? 0), calls: Number(row.calls),
    inTok: Number(row.inTok ?? 0), outTok: Number(row.outTok ?? 0),
    byPurpose: byPurpose.map((p) => ({ purpose: p.purpose, cost: Number(p.cost ?? 0), calls: Number(p.calls) })),
  };
}

export async function getBenchmarkEntities(projectId: number) {
  const db = await getDb();
  return db.select().from(benchmarkEntities).where(eq(benchmarkEntities.projectId, projectId));
}

/** Alert delle ultime 24h: alimenta il badge rosso in sidebar. */
/** Battito del progetto per la favicon live: volume e tono delle ultime 24h. */
export async function getPulse(projectId: number): Promise<{ mentions24h: number; sentiment: number | null }> {
  const db = await getDb();
  const { where: scope } = await loadProjectCoverage(projectId);
  const since = new Date(Date.now() - 24 * 3600_000);
  const [row] = await db
    .select({
      n: sql<number>`count(*)`,
      s: sql<number | null>`avg(${mentions.sentimentScore})`,
    })
    .from(mentions)
    .where(and(scope, gte(mentions.publishedAt, since)));
  return { mentions24h: Number(row?.n ?? 0), sentiment: row?.s === null || row?.s === undefined ? null : Number(row.s) };
}

export async function getRecentAlertCount(projectId: number): Promise<number> {
  const db = await getDb();
  const { alerts } = await import('@/lib/db/schema');
  const { revision } = await loadProjectCoverage(projectId, 'unfiltered');
  const [row] = await db.select({ n: sql<number>`count(*)` }).from(alerts)
    .where(and(eq(alerts.projectId, projectId), alertScope(revision),
      gte(alerts.createdAt, new Date(Date.now() - 24 * 3600_000))));
  return Number(row.n);
}
