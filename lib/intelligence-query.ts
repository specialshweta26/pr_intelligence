import { sql, type SQL } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { getCampaigns } from '@/lib/media-relations';
import { instagramAudienceItems, mentions, meta, prCampaigns, prPlacements, projects, youtubeBrandSettings } from '@/lib/db/schema';
import { itemIdentity, projectCoverage } from '@/lib/one8-coverage';
import { marketWhere, placedAudienceSql, placedSql } from '@/lib/markets';
import { themes } from '@/lib/themes';
import { youtubeCompared } from '@/lib/youtube/baseline';
import { bucketDates, type IntelligenceScope } from '@/lib/intelligence-scope';

type Project = typeof projects.$inferSelect;
export type IntelligenceContext = { project: Project; scope: IntelligenceScope; instagramAccounts?: string[];
  /** Owned Instagram accounts that speak for the home market. */ homeAccounts?: string[];
  /** Leaves private messages out of every count and list. */ withoutDirectMessages?: boolean };

export const intelligenceMetrics = {
  articles: {
    label: 'News articles', definition: 'Collected article placements that match the brand query. Repeated copies of the same URL count once.',
    filter: sql`kind = 'article'`, measure: sql`count(*)::int`, unit: 'count',
  },
  posts: {
    label: 'Social and other posts', definition: 'Distinct Listening records that match the brand query and are neither articles nor YouTube videos.',
    filter: sql`kind = 'post'`, measure: sql`count(*)::int`, unit: 'count',
  },
  videos: {
    label: 'YouTube videos', definition: 'Distinct YouTube videos that match the brand query.',
    filter: sql`kind = 'video'`, measure: sql`count(*)::int`, unit: 'count',
  },
  audience: {
    label: 'Instagram audience items', definition: 'Distinct audience items from authorized owned accounts. A tagged post and a mention on that same post count once.',
    filter: sql`kind = 'audience'`, measure: sql`count(*)::int`, unit: 'count',
  },
  interactions: {
    label: 'Reported post interactions', definition: 'Sum of available likes, comments and shares on Listening posts using the latest stored counters. Views, audience text items and, until YouTube approves it, YouTube videos are excluded.',
    filter: sql`kind in ('post', 'video') and interactions is not null`, measure: sql`sum(interactions)::float8`, unit: 'count',
  },
  sentiment: {
    label: 'Net sentiment score', definition: '100 × (positive − negative) ÷ classified items. Neutral and mixed are in the denominator. Unclassified items are excluded.',
    filter: sql`sentiment not in ('unclassified', 'withheld')`,
    measure: sql`100.0 * ((count(*) filter (where sentiment = 'positive')) - (count(*) filter (where sentiment = 'negative'))) / nullif(count(*), 0)`, unit: 'points',
  },
} as const;
export type IntelligenceMetric = keyof typeof intelligenceMetrics;

export function intelligenceMetric(value: unknown): IntelligenceMetric | undefined {
  return typeof value === 'string' && Object.hasOwn(intelligenceMetrics, value) ? value as IntelligenceMetric : undefined;
}

/** The rules of `themeOf`, as a Postgres expression over a topic label. */
export function themeSql(topic: SQL): SQL {
  return sql`case ${sql.join(themes.flatMap(({ id, pattern }) => pattern
    ? [sql`when lower(trim(${topic})) ~ ${sql.raw(`'${pattern}'`)} then ${sql.raw(`'${id}'`)}`] : []), sql` `)} else 'other' end`;
}

const numericEngagement = (field: string) => sql`case when jsonb_typeof(${mentions.engagement}->${field}::text) = 'number'
  then (${mentions.engagement}->>${field}::text)::numeric end`;
const likes = numericEngagement('likes');
const comments = numericEngagement('comments');
const shares = numericEngagement('shares');

/**
 * YouTube does not allow new scores or totals made from its data without its approval. Until an admin records it, a brand
 * whose videos come from the YouTube engine keeps them out of sentiment, themes and interactions, as `youtubeAnalysisOff` does.
 */
const withheldSql = (projectId: number) => sql`${isVideo} and exists (select 1 from ${meta} join ${youtubeBrandSettings} on ${youtubeBrandSettings.projectId} = ${projectId}
  and ${youtubeBrandSettings.active} where ${meta.key} = 'youtube_settings' and ${meta.value}->>'enabled' = 'true' and coalesce(${meta.value}->>'derivedAnalysisApproved', 'false') <> 'true')`;
const isVideo = sql`(${mentions.source} = 'youtube' and ${mentions.kind} = 'post')`;

function collection({ project, scope, instagramAccounts, homeAccounts, withoutDirectMessages }: IntelligenceContext) {
  const conditions: SQL[] = [];
  const withheld = withheldSql(project.id);
  if (withoutDirectMessages) conditions.push(sql`channel <> 'dm'`);
  if (scope.kind) conditions.push(sql`kind = ${scope.kind}`);
  if (scope.source) conditions.push(sql`platform = ${scope.source}`);
  if (scope.account) conditions.push(sql`kind = 'audience'`);
  const inMarket = marketWhere(sql`market`, sql`basis`, scope.market);
  if (inMarket) conditions.push(inMarket);
  if (scope.basis) conditions.push(sql`basis = ${scope.basis}`);
  if (scope.author) conditions.push(sql`author = ${scope.author}`);
  if (scope.interaction) conditions.push(sql`kind = 'audience' and channel ${scope.interaction === 'comments' ? sql`in ('comment', 'reply')` : sql`= ${scope.interaction}`}`);
  if (scope.post) conditions.push(sql`parent_media_id = ${scope.post}`);
  if (scope.language) conditions.push(sql`coalesce(language, 'unknown') = ${scope.language}`);
  if (scope.country) conditions.push(sql`coalesce(country, 'unknown') = ${scope.country}`);
  if (scope.sentiment) conditions.push(sql`sentiment = ${scope.sentiment}`);
  if (scope.community) conditions.push(sql`community = ${scope.community}`);
  if (scope.aspect && scope.topic) conditions.push(sql`exists (
    select 1 from jsonb_array_elements(records.aspects) as entry(value)
    where lower(trim(entry.value->>'name')) = lower(trim(${scope.topic}::text)) and entry.value->>'sentiment' = ${scope.aspect})`);
  if (scope.theme) conditions.push(sql`exists (
    select 1 from jsonb_array_elements_text(records.topics) as entry(value)
    where nullif(trim(entry.value), '') is not null and ${themeSql(sql`entry.value`)} = ${scope.theme})`);
  if (scope.topic) conditions.push(sql`exists (
    select 1 from jsonb_array_elements_text(records.topics) as entry(value)
    where lower(trim(entry.value)) = lower(trim(${scope.topic}::text)))`);
  if (scope.format) conditions.push(sql`coalesce(format, 'unknown') = ${scope.format}`);
  if (scope.campaign) conditions.push(sql`exists (
    select 1 from ${prPlacements} join ${prCampaigns} on ${prPlacements.campaignId} = ${prCampaigns.id}
    where ${prCampaigns.projectId} = ${project.id} and ${prCampaigns.id} = ${scope.campaign}
      and (${prPlacements.articleId} = mention_id or (url is not null and ${prPlacements.url} = records.url)))`);
  if (scope.q) conditions.push(sql`strpos(lower(concat_ws(' ', title, body, author, topics::text)), lower(${scope.q})) > 0`);

  // Choose a single representative for repeated URLs before applying any drill-down filters.
  // Preserve URL query strings because some publishers identify articles by a query parameter.
  return sql`with public_records as (
    select distinct on (${mentions.kind}, identity)
      ${mentions.id}::text as item_id, ${mentions.id} as mention_id, case when ${isVideo} then 'video' else ${mentions.kind} end as kind, trim(${mentions.community}) as community,
      ${mentions.source} as platform, ${mentions.source} as channel, ${mentions.title} as title,
      ${mentions.content} as body, trim(${mentions.author}) as author, ${mentions.url} as url,
      null::text as parent_media_id, null::text as account_id, ${mentions.publishedAt} as published_at, ${mentions.fetchedAt} as collected_at,
      nullif(lower(${mentions.country}), '') as country,
      case when lower(${mentions.language}) ~ '^[a-z]{2,3}(-[a-z]{2,8})?$' then lower(${mentions.language}) end as language,
      case when ${withheld} then 'withheld' else case lower(${mentions.sentiment})
        when 'positive' then 'positive' when 'positivo' then 'positive'
        when 'negative' then 'negative' when 'negativo' then 'negative'
        when 'neutral' then 'neutral' when 'neutro' then 'neutral'
        when 'mixed' then 'mixed' when 'misto' then 'mixed' else 'unclassified' end end as sentiment,
      case when ${withheld} then '[]'::jsonb else coalesce(${mentions.topics}, '[]'::jsonb) end as topics, '[]'::jsonb as aspects, ${mentions.instagramFormat} as format,
      case when not (${withheld}) and (${likes} is not null or ${comments} is not null or ${shares} is not null)
        then (coalesce(${likes}, 0) + coalesce(${comments}, 0) + coalesce(${shares}, 0))::float8 end as interactions,
      case when not (${withheld}) then ${mentions.sentimentScore}::float8 end as polarity, ${placedSql(project.marketMode)} as placed,
      ${itemIdentity} as identity,
      0 as repeats
    from ${mentions} where ${projectCoverage(project, 'all').where}
    order by ${mentions.kind}, identity, ${mentions.fetchedAt}, ${mentions.id}
  ), collected as (
    select item_id, mention_id, kind, community, platform, channel, title, body, author, url,
      parent_media_id, account_id, published_at, collected_at, country, language, sentiment, topics, aspects, format, interactions, polarity, placed, repeats
    from public_records
    ${instagramAccounts?.length ? sql`union all
      (select distinct on (${instagramAudienceItems.itemKey}) ${instagramAudienceItems.itemKey},
        null::int, 'audience', null::text, 'instagram', ${instagramAudienceItems.source},
        null::text, ${instagramAudienceItems.body}, ${instagramAudienceItems.author}, ${instagramAudienceItems.details}->>'url', ${instagramAudienceItems.mediaId}, ${instagramAudienceItems.accountId}, ${instagramAudienceItems.publishedAt},
        null::timestamptz, null::text, null::text, ${instagramAudienceItems.sentiment},
        coalesce((select jsonb_agg(distinct label->>'name') from jsonb_array_elements(${instagramAudienceItems.topics}) as label), '[]'::jsonb),
        ${instagramAudienceItems.topics}, ${instagramAudienceItems.format}, null::float8, null::float8,
        ${placedAudienceSql(sql`${instagramAudienceItems.accountId}`, homeAccounts ?? [], project.marketMode)},
        coalesce(jsonb_array_length(${instagramAudienceItems.details}->'repeats'), 0)
      from ${instagramAudienceItems} where ${instagramAudienceItems.projectId} = ${project.id}
        and ${instagramAudienceItems.accountId} in (${sql.join(instagramAccounts.map((id) => sql`${id}`), sql`, `)})
      order by ${instagramAudienceItems.itemKey}, (${instagramAudienceItems.format} = 'unknown'), ${instagramAudienceItems.accountId})` : sql``}
  ), records as (
    select *, split_part(placed, ':', 1) as market, split_part(placed, ':', 2) as basis from collected
  ), scoped as (
    select *, ${scope.clock === 'collected' ? sql`collected_at` : sql`published_at`} as activity_at
    from records ${conditions.length ? sql`where ${sql.join(conditions, sql` and `)}` : sql``}
  )`;
}

const dayBoundary = (day: string) => `${day}T00:00:00+05:30`;
const followingDay = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
const between = (from: string, to: string) => sql`activity_at >= ${from}::timestamptz and activity_at < ${to}::timestamptz`;

export async function getIntelligenceOverview(context: IntelligenceContext) {
  const { scope } = context;
  const db = await getDb();
  const entries = Object.entries(intelligenceMetrics) as [IntelligenceMetric, typeof intelligenceMetrics[IntelligenceMetric]][];
  const point = sql`to_char(date_trunc(${scope.bucket}, activity_at at time zone 'Asia/Kolkata'), 'YYYY-MM-DD')`;
  const timeline = scope.timeline === 'topic' ? sql`
    select 'time', ${point} || '|' || topic, count(*)::float8, null::float8
    from current_items cross join lateral (
      select distinct lower(trim(value)) as topic from jsonb_array_elements_text(current_items.topics) where nullif(trim(value), '') is not null
    ) labels group by 2` : sql`
    select 'time', ${point} || '|' || ${scope.timeline === 'source' ? sql`platform` : scope.timeline === 'sentiment' ? sql`sentiment` : sql`''`},
      count(*)::float8, null::float8 from current_items ${scope.timeline === 'sentiment' ? sql`where sentiment <> 'withheld'` : sql``} group by 2`;
  const result = await db.execute(sql`${collection(context)},
    current_items as (select * from scoped where ${between(scope.from, scope.to)}),
    previous_items as (select * from scoped where ${between(scope.previousFrom, scope.from)})
    ${sql.join(entries.map(([key, def]) => sql`select 'metric' as section, ${key}::text as label,
      (select ${def.measure} from current_items where ${def.filter})::float8 as value,
      (select ${def.measure} from previous_items where ${def.filter})::float8 as previous`), sql` union all `)}
    union all ${timeline}
    union all select 'source', platform, count(*)::float8, null from current_items group by 2
    union all select 'sentiment', sentiment, count(*)::float8, null from current_items where sentiment <> 'withheld' group by 2
    union all select 'topic', topic, count(*)::float8, null from current_items cross join lateral (
      select distinct lower(trim(value)) as topic from jsonb_array_elements_text(current_items.topics)
      where nullif(trim(value), '') is not null
    ) labels group by 2
    union all select 'coverage', 'current', count(*)::float8, (select count(*)::float8 from previous_items) from current_items
    union all select 'freshness', coalesce(to_char(max(collected_at) at time zone 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI'), ''), null, null from scoped`);
  return result.rows as { section: string; label: string; value: number | null; previous: number | null }[];
}

export type BrandPulseRow = {
  section: 'side' | 'source' | 'theme' | 'topic' | 'publication' | 'slot' | 'themeSource' | 'market' | 'basis' | 'language' | 'voice' | 'community';
  label: string; detail: string | null; kind: 'article' | 'post' | 'video' | 'audience';
  items: number; previous: number; positive: number; neutral: number; mixed: number; negative: number; unclassified: number; interactions: number | null;
};

/** Counts for one group of `spans` rows, split into this period and the one before it. */
const pulseCounts = sql`count(*) filter (where in_period)::int as items, count(*) filter (where not in_period)::int as previous,
    count(*) filter (where in_period and sentiment = 'positive')::int as positive,
    count(*) filter (where in_period and sentiment = 'neutral')::int as neutral,
    count(*) filter (where in_period and sentiment = 'mixed')::int as mixed,
    count(*) filter (where in_period and sentiment = 'negative')::int as negative,
    count(*) filter (where in_period and sentiment = 'unclassified')::int as unclassified,
    (sum(interactions) filter (where in_period))::float8 as interactions`;
// A single day is read by the hour. Longer periods are read by the day.
const slotSql = (scope: IntelligenceScope) =>
  sql`to_char(activity_at at time zone 'Asia/Kolkata', ${sql.raw(scope.start === scope.end ? "'YYYY-MM-DD HH24'" : "'YYYY-MM-DD'")})`;
const themeLabels = sql`cross join lateral (
      select distinct ${themeSql(sql`value`)} as theme from jsonb_array_elements_text(spans.topics)
      where nullif(trim(value), '') is not null) grouped`;
const topicLabels = sql`cross join lateral (
      select distinct lower(trim(value)) as topic from jsonb_array_elements_text(spans.topics)
      where nullif(trim(value), '') is not null) labels`;

/**
 * The same counts split by market, language or channel. `detail` holds that split, so a page can
 * show trends, themes and sources for each one, and every count equals its evidence link.
 */
export async function getSplitPulse(context: IntelligenceContext, split: 'market' | 'language' | 'platform') {
  const db = await getDb();
  const by = split === 'language' ? sql`coalesce(language, 'unknown')` : sql.raw(split);
  const group = (section: BrandPulseRow['section'], label: SQL, join: SQL = sql``, where: SQL = sql`true`) =>
    sql`select ${sql.raw(`'${section}'`)} as section, ${label} as label, ${by} as detail, kind, ${pulseCounts} from spans ${join} where ${where} group by 2, 3, 4`;
  const result = await db.execute(sql`${collection(context)},
    spans as (select *, ${between(context.scope.from, context.scope.to)} as in_period from scoped where ${between(context.scope.previousFrom, context.scope.to)})
    ${sql.join([
      group('side', sql`kind`), group('slot', slotSql(context.scope)), group('theme', sql`theme`, themeLabels),
      ...split === 'platform' ? [
        group('topic', sql`topic`, topicLabels), group('language', sql`coalesce(language, 'unknown')`), group('voice', sql`author`, sql``, sql`nullif(trim(author), '') is not null`),
        group('community', sql`community`, sql``, sql`nullif(trim(community), '') is not null`),
      ] : [group('source', sql`platform`)],
      ...split === 'market' ? [group('basis', sql`basis`, sql``, sql`basis <> ''`)] : [],
    ], sql` union all `)}`);
  return result.rows as BrandPulseRow[];
}

/**
 * One brand's PR, social and community figures. It reads the same filtered records as the
 * evidence explorer, so each count equals the number of items behind its link.
 */
export async function getBrandPulse(context: IntelligenceContext) {
  const { scope } = context;
  const db = await getDb();
  const slot = slotSql(scope);
  const counts = pulseCounts;
  const topics = sql`cross join lateral (
    select distinct lower(trim(value)) as topic, ${themeSql(sql`value`)} as theme
    from jsonb_array_elements_text(spans.topics) where nullif(trim(value), '') is not null) labels`;
  const result = await db.execute(sql`${collection(context)},
    spans as (select *, ${between(scope.from, scope.to)} as in_period from scoped where ${between(scope.previousFrom, scope.to)})
    select 'side' as section, kind as label, null as detail, kind, ${counts} from spans group by kind
    union all select 'source', platform, null, kind, ${counts} from spans group by platform, kind
    union all select 'theme', theme, null, kind, ${counts} from spans cross join lateral (
      select distinct ${themeSql(sql`value`)} as theme from jsonb_array_elements_text(spans.topics)
      where nullif(trim(value), '') is not null) grouped group by theme, kind
    union all select 'themeSource', theme, platform, kind, ${counts} from spans cross join lateral (
      select distinct ${themeSql(sql`value`)} as theme from jsonb_array_elements_text(spans.topics)
      where nullif(trim(value), '') is not null) grouped group by theme, platform, kind
    union all select 'topic', topic, theme, kind, ${counts} from spans ${topics} group by topic, theme, kind
    union all select 'publication', community, null, kind, ${counts} from spans
      where kind = 'article' and nullif(trim(community), '') is not null group by community, kind
    union all select 'slot', ${slot}, null, kind, ${counts} from spans group by 2, kind`);
  return result.rows as BrandPulseRow[];
}

/** How many items hold each phrase, by type and platform. It searches the same text as `q` does, so a count equals the items behind its link. */
export async function namedCounts(context: IntelligenceContext, names: string[]): Promise<{ name: string; kind: string; platform: string; now: number; before: number }[]> {
  const { scope } = context;
  const result = await (await getDb()).execute(sql`${collection(context)},
    texts as materialized (select kind, platform, ${between(scope.from, scope.to)} as in_period, lower(concat_ws(' ', title, body, author, topics::text)) as words
      from scoped where ${between(scope.previousFrom, scope.to)})
    select names.name, kind, platform, count(*) filter (where in_period)::int as now, count(*) filter (where not in_period)::int as before
    from (select distinct value as name from jsonb_array_elements_text(${JSON.stringify(names)}::jsonb)) names join texts on strpos(words, lower(names.name)) > 0
    group by 1, 2, 3`);
  return result.rows as { name: string; kind: string; platform: string; now: number; before: number }[];
}

/**
 * Whether the comparison period was collected, so growth means something. `video` is separate because YouTube is searched
 * day by day: until the earlier days are done, a rise only shows that they are missing.
 */
export async function baselines({ project, scope }: IntelligenceContext) {
  const db = await getDb();
  const [[row], video] = await Promise.all([
    db.select({ first: sql<string | null>`min(${mentions.fetchedAt})` }).from(mentions).where(sql`${mentions.projectId} = ${project.id}`),
    youtubeCompared(project.id, scope),
  ]);
  const base = Boolean(row?.first && new Date(row.first) <= new Date(scope.previousFrom));
  return { base, video: video ?? base };
}

/** The same answer for everything a scope counts together. YouTube matters only when the scope includes it. */
export async function hasBaseline(context: IntelligenceContext) {
  const { kind, source, account, interaction, post } = context.scope;
  const { base, video } = await baselines(context);
  const withVideo = (!kind || kind === 'video') && (!source || source === 'youtube') && !account && !interaction && !post;
  return kind === 'video' ? video : base && (video || !withVideo);
}

export type IntelligenceEvidenceRow = {
  item_id: string; kind: 'article' | 'post' | 'video' | 'audience'; platform: string; channel: string;
  title: string | null; preview: string | null; author: string | null; community: string | null; url: string | null; parent_media_id: string | null;
  /** Other posts the same person left this same comment on. */
  repeats: number;
  published_at: Date | string; collected_at: Date | string | null; country: string | null; language: string | null;
  sentiment: string; topics: string[]; format: string | null; interactions: number | null; polarity: number | null;
  mention_id: number | null; market: string; basis: string;
};

export function intelligenceEvidenceOptions(params: Record<string, unknown>): { metric?: IntelligenceMetric; bucket?: string; evidenceFrom?: string; evidenceTo?: string; page: number } {
  const iso = (value: unknown) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
    && Number.isFinite(Date.parse(value)) ? value : undefined;
  return {
    evidenceFrom: iso(params.evidenceFrom), evidenceTo: iso(params.evidenceTo),
    metric: intelligenceMetric(params.metric), bucket: typeof params.point === 'string' ? params.point : undefined,
    page: typeof params.page === 'string' && /^\d{1,5}$/.test(params.page) ? Math.max(1, Number(params.page)) : 1,
  };
}

export async function getIntelligenceEvidence(context: IntelligenceContext, options: ReturnType<typeof intelligenceEvidenceOptions>, pageSize = 35) {
  const { scope } = context;
  const db = await getDb();
  const range = options.bucket ? bucketDates(scope, options.bucket) : { from: scope.start, to: scope.end };
  const metric = options.metric && intelligenceMetrics[options.metric];
  const from = new Date(Math.max(Date.parse(dayBoundary(range.from)), options.evidenceFrom ? Date.parse(options.evidenceFrom) : -Infinity));
  const to = new Date(Math.min(Date.parse(dayBoundary(followingDay(range.to))), options.evidenceTo ? Date.parse(options.evidenceTo) : Infinity));
  const cte = sql`${collection(context)}, evidence as (select * from scoped
    where ${between(from.toISOString(), to.toISOString())}${metric ? sql` and (${metric.filter})` : sql``})`;
  const [result, counts] = await Promise.all([
    db.execute(sql`${cte} select item_id, kind, platform, channel, title, left(body, case when kind = 'audience' then 4000 else 360 end) as preview, author, community, url,
        parent_media_id, published_at, collected_at, country, language, sentiment, topics, format, interactions, polarity, mention_id, market, basis, repeats
      from evidence order by activity_at desc, kind, item_id limit ${pageSize} offset ${(options.page - 1) * pageSize}`),
    db.execute(sql`${cte} select count(*)::int as total, ${metric ? metric.measure : sql`count(*)::int`}::float8 as value from evidence`),
  ]);
  return { rows: result.rows as IntelligenceEvidenceRow[], total: Number(counts.rows[0].total),
    value: counts.rows[0].value as number | null, pageSize, range };
}

export async function intelligenceFacets({ project }: IntelligenceContext) {
  const db = await getDb();
  const [facets, campaigns] = await Promise.all([
    db.execute(sql`select 'source' as field, ${mentions.source} as label from ${mentions} where ${projectCoverage(project, 'all').where} group by 2
      union all select 'country', lower(${mentions.country}) from ${mentions}
      where ${mentions.projectId} = ${project.id} and ${mentions.country} is not null group by 2
      union all select 'language', lower(${mentions.language}) from ${mentions}
      where ${mentions.projectId} = ${project.id} and ${mentions.language} is not null group by 2 order by 1, 2`),
    getCampaigns(project.id).then((list) => list.map(({ id, name }) => ({ id, name })).toSorted((a, b) => a.name.localeCompare(b.name))),
  ]);
  return { values: facets.rows as { field: string; label: string }[], campaigns };
}
