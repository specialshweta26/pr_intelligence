import { and, eq, gte, or, sql, type SQL } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { getDb } from '@/lib/db';
import { mentions, projects } from '@/lib/db/schema';
import { one8BrandPattern as brand, one8RestaurantPattern } from '@/lib/one8-brand';
import { getAgilitasScope, agilitasMentionWhere } from '@/lib/agilitas-scope-server';
import { defaultMarket, placedWhere } from '@/lib/markets';
import { compilePlan, fold, requiredGroups, type CompiledQuery } from '@/lib/query-plan';

/** What makes two collected rows the same item: one link, or one source's own id. A query string can name the article, so it is kept. */
export const itemIdentity = sql`case when ${mentions.url} ~* '^https?://' then regexp_replace(${mentions.url}, '#.*$', '')
        else ${mentions.source} || ':' || ${mentions.externalId} end`;

/** Keeps the first collected copy of each item, as the evidence explorer does, so both count it once. */
export const firstCopyWhere = (within: SQL) => sql`${mentions.id} in (select distinct on (${mentions.kind}, ${itemIdentity}) ${mentions.id}
  from ${mentions} where ${within} order by ${mentions.kind}, ${itemIdentity}, ${mentions.fetchedAt}, ${mentions.id})`;

export function isOne8Project(project: Pick<typeof projects.$inferSelect, 'name' | 'queryPlan'>) {
  return project.name === 'one8 PR Intelligence' || Boolean(project.queryPlan?.queries.some((q) => q.id === 'one8-core'));
}

const kohli = String.raw`\m(virat([[:space:]]+kohli)?|kohli)\M`;
const kohliAction = String.raw`^[[:space:]“"']*(virat[[:space:]]+kohli|kohli)([[:space:]]+(debuts?|launch(es|ed)?|unveil(s|ed)?|announces?|backs?|invests?|joins?|reveals?|partners?|signs?|opens?|raises?|becomes?|takes?)|['’]s[[:space:]]+(agilitas[[:space:]]+)?(stake|shareholding))\M`;
const headline = sql`coalesce(${mentions.title}, '')`;
const summary = sql`(${headline} || ' ' || ${mentions.content})`;

export const one8Coverage = sql`(${summary} ~* ${brand} AND ${summary} !~* ${one8RestaurantPattern})`;

const searchText = sql`regexp_replace(normalize(lower(${summary}), NFD), ${'[\u0300-\u036f]'}, '', 'g')`;

export function compiledQueryCondition(query: CompiledQuery): SQL {
  const containsAny = (terms: string[]) =>
    or(...terms.map((term) => sql`strpos(${searchText}, ${fold(term)}) > 0`)) ?? sql`false`;

  return and(
    query.exactOne8 ? one8Coverage : undefined,
    ...requiredGroups(query).map(containsAny),
    query.exclude.length ? sql`not (${containsAny(query.exclude)})` : undefined,
  )!;
}

type CoverageProject = Pick<typeof projects.$inferSelect, 'id' | 'name' | 'queryPlan' | 'mode'> & { marketMode?: string | null };

/** Keeps the items of one market. Without a choice, the brand's own default applies. */
export const mentionMarketWhere = (project: { marketMode?: string | null }, market: string | undefined = defaultMarket(project.marketMode)) =>
  placedWhere(project.marketMode, market);

/** `market` overrides the market the brand opens on. `all` reads every country. */
export function projectCoverage(project: CoverageProject, market: string | undefined = defaultMarket(project.marketMode)) {
  const one8 = isOne8Project(project);
  const plan = project.mode === 'upload' || project.mode === 'talkwalker' ? null : project.queryPlan;
  const byId = eq(mentions.projectId, project.id);
  const queries = project.queryPlan ? compilePlan(project.queryPlan) : [];
  const subjects = new Set(plan?.concepts.filter(({ role }) => role === 'subject').map(({ id }) => id));
  const brandQueries = new Set(plan?.queries
    .filter(({ all }) => all.some((concept) => subjects.has(concept)))
    .map(({ id }) => id));
  const active = one8 ? queries.filter((query) => query.exactOne8)
    : subjects.size ? queries.filter(({ id }) => brandQueries.has(id)) : queries;
  const scoped = Boolean(one8 || plan);
  const marketFilter = mentionMarketWhere(project, market);
  const revision = scoped || marketFilter
    ? createHash('sha256').update(JSON.stringify([one8, plan?.updatedAt, active, ...marketFilter ? [project.marketMode, market] : []]))
      .digest('hex').slice(0, 16)
    : null;
  const matching = plan
    ? and(byId, or(...active.map(compiledQueryCondition)) ?? sql`false`)!
    : one8 ? and(byId, one8Coverage)! : byId;
  const where = marketFilter ? and(matching, marketFilter)! : matching;
  return { where, matching, revision, queries, active, one8, updatedAt: plan?.updatedAt ?? null };
}

export async function getCoverageProject(projectId: number) {
  const db = await getDb();
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId));
  return project;
}

export async function loadProjectCoverage(projectId: number, window: 'current' | 'comparison' | 'source' | 'unfiltered' = 'current') {
  const [project, filters] = await Promise.all([getCoverageProject(projectId), window === 'unfiltered' ? null : getAgilitasScope()]);
  const ignored = !filters || Boolean(filters.brand && filters.brand !== projectId);
  const coverage = projectCoverage(project ?? { id: projectId, name: '', queryPlan: null, mode: 'listening' }, ignored ? undefined : filters.market);
  if (!filters || ignored || window === 'unfiltered') {
    return { ...coverage, filters: null, baseWhere: coverage.where };
  }
  const revision = createHash('sha256').update(JSON.stringify([coverage.revision, filters.from, filters.to, filters.source, window]))
    .digest('hex').slice(0, 16);
  return { ...coverage, where: and(coverage.where, agilitasMentionWhere({ ...filters, market: 'all' }, window))!, revision, filters, baseWhere: coverage.where };
}

export function coverageCacheSuffix(revision: string | null) {
  return revision ? `:coverage:${revision}` : '';
}

export const one8LeadLabels = {
  kohli: 'Virat Kohli-led',
  brand: 'Brand-led',
  unclear: 'Mixed or unclear',
} as const;
export type One8Lead = keyof typeof one8LeadLabels;

// Attribute an explicit opening action to Kohli. A possessive brand reference
// such as “Virat Kohli’s one8 launches…” remains in the mixed group.
export const one8Lead = sql<One8Lead>`CASE
  WHEN ${headline} ~* ${kohliAction} THEN 'kohli'
  WHEN ${headline} ~* ${kohli} AND ${headline} !~* ${brand} THEN 'kohli'
  WHEN ${headline} ~* ${brand} AND ${headline} !~* ${kohli} THEN 'brand'
  ELSE 'unclear'
END`;

export function compareCacheKey(project: CoverageProject) {
  return `compare:events:${project.id}:${new Date().toISOString().slice(0, 10)}${coverageCacheSuffix(projectCoverage(project).revision)}`;
}

export async function one8CoverageSplit(projectId: number, since: Date) {
  const db = await getDb();
  const { where, filters } = await loadProjectCoverage(projectId);
  const rows = await db.select({ lead: one8Lead, count: sql<number>`count(*)::int` })
    .from(mentions).where(and(where, eq(mentions.kind, 'article'),
      filters ? undefined : gte(mentions.publishedAt, since))).groupBy(sql`1`);
  const counts = { kohli: 0, brand: 0, unclear: 0 };
  for (const { lead, count } of rows) counts[lead] = count;
  return counts;
}
