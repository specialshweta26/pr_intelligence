import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { brandName } from '@/lib/brand-name';
import { EMV_ASSUMPTIONS, emvReport } from '@/lib/emv';
import { adsReport, type AdFigures } from '@/lib/instagram-ads';
import { instagramOutside } from '@/lib/instagram-outside';
import { bestOf, hashtagPerformance, instagramComments, instagramReport, instagramTagged, postEngagement, storyTotals } from '@/lib/instagram-report';
import { scopedContext } from '@/lib/intelligence-context';
import { baselines, getIntelligenceEvidence, getSplitPulse, hasBaseline, type BrandPulseRow, type IntelligenceContext } from '@/lib/intelligence-query';
import { intelligenceKinds, intelligencePeriods, intelligenceScope, intelligenceSentiments, intelligenceTimeZone, type IntelligenceScope } from '@/lib/intelligence-scope';
import { languageLabel, marketBases, marketLabel, type MarketBasis } from '@/lib/markets';
import { brandInput, findBrand, listBrands } from '@/lib/mcp-brands';
import { getCampaignActivity, getCampaigns, getMediaLists, searchJournalists, uniqueJournalists } from '@/lib/media-relations';
import { getOwnedInstagramAccounts, getOwnedInstagramSnapshot } from '@/lib/owned-instagram';
import { netSentiment, rank, snapshotOf, tally, type Tally } from '@/lib/portfolio';
import { getPointOfView } from '@/lib/pov';
import { prIntelligence } from '@/lib/pr-intelligence';
import { withAgilitasScope } from '@/lib/agilitas-scope-server';
import { sourceLabel } from '@/lib/source-label';
import { themeIds, themeLabel } from '@/lib/themes';

// The tools behind the brand, PR and social pages. Each one calls the function its page calls, so an assistant
// and the page give the same figure. None of them calls the AI or an outside service.

export const INTELLIGENCE_TOOLS = [
  { name: 'agilitas_brands', title: 'Compare brands', description: 'All brands side by side for one period, or one brand: news articles, social posts, YouTube videos and comments on own handles, net sentiment, top themes, top publications, connected social handles with followers. Start here for "how are our brands doing" or a first look at one brand.' },
  { name: 'agilitas_pr', title: 'PR intelligence', description: 'Press coverage of a brand: editorial articles (press releases are counted apart), sentiment, how prominently the brand appears, outlet tiers, top publications, rising topics, share of voice against competitors, key messages found in coverage, and the latest articles with links.' },
  { name: 'agilitas_social', title: 'Social intelligence', description: 'The public conversation by channel (Instagram, YouTube, Reddit and others) and the comments on own handles: volume, interactions, sentiment, themes, topics, most active public accounts and communities. News articles are left out; use agilitas_pr for those.' },
  { name: 'agilitas_instagram', title: 'Own Instagram performance', description: 'How a brand’s own Instagram handles perform, from Meta: followers, reach, views, profile visits, posts and engagement, best posts with links, formats, hashtags, stories, paid against organic views, and the tone of comments.' },
  { name: 'agilitas_instagram_mentions', title: 'Instagram posts by other people', description: 'What other people post about a brand on Instagram: posts that tag the handle and posts found through brand hashtags, with likes, comments, tone, the accounts that post most, and the top posts with links. Compare with agilitas_instagram for "ours against others".' },
  { name: 'agilitas_ads', title: 'Instagram and Facebook ads', description: 'Ad spend, impressions, clicks, purchases, sales value, return on ad spend and cost per purchase from the connected Meta ad accounts, by platform, campaign and ad.' },
  { name: 'agilitas_media_value', title: 'Earned media value', description: 'An estimate in rupees of what coverage would cost as advertising, by source and by item, with the assumptions used. It is an estimate and must be reported as one.' },
  { name: 'agilitas_markets', title: 'Countries and languages', description: 'Where a brand’s coverage comes from: India, other countries and unconfirmed, and by language, each with sentiment, themes and how the country was decided.' },
  { name: 'agilitas_media_relations', title: 'Journalists and campaigns', description: 'Journalists who wrote about a topic, with outlet and the article that proves it, plus the PR campaigns logged for a brand with pitches and confirmed placements.' },
  { name: 'agilitas_point_of_view', title: 'Point of View', description: 'The written thesis already saved for a brand: headline, main arguments with figures, counter signals, implications and what to watch, with the sources it cites. It is never written anew from here.' },
  { name: 'agilitas_search', title: 'Search articles, posts and comments', description: 'The items behind every figure, newest first, with links: filter by words, type, channel, sentiment, theme, topic, publication, country, language or author. Use it to quote evidence. "total" is the number of matches.' },
];

const round = (value: number | null | undefined, digits = 1) => value == null ? null : Math.round(value * 10 ** digits) / 10 ** digits;
/** A change from almost nothing gives a percentage in the thousands, which says nothing about performance. */
const change = (value: number | null) => value === null || Math.abs(value) > 1000 ? null : round(value);
type Reply = { content: { type: 'text'; text: string }[]; isError?: boolean };
const answer = (payload: unknown): Reply => ({ content: [{ type: 'text', text: JSON.stringify(payload) }] });
const fail = (text: string): Reply => ({ content: [{ type: 'text', text }], isError: true });

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const periodInput = {
  period: z.enum(Object.keys(intelligencePeriods) as [keyof typeof intelligencePeriods]).optional().describe('Default 30d. Days run midnight to midnight, India time. Use custom with start and end'),
  start: day.optional().describe('First day, YYYY-MM-DD. Setting start and end selects a custom period'),
  end: day.optional().describe('Last day, YYYY-MM-DD, included'),
};
const marketInput = { market: z.string().regex(/^(?:[a-z]{2}|unknown|other|all)$/).optional().describe('Country code such as "in", "other" for every country but India, "unknown", or "all". Default: the brand’s own setting') };
const limitInput = (fallback: number, most: number) => ({ limit: z.number().int().min(1).max(most).optional().describe(`Length of each list (default ${fallback})`) });

type BrandArgs = { brand?: string; project_id?: number };
type PeriodArgs = { period?: string; start?: string; end?: string };

function readScope(args: PeriodArgs, filters: Record<string, string | undefined> = {}): IntelligenceScope | { error: string } {
  const custom = args.start !== undefined || args.end !== undefined || args.period === 'custom';
  const scope = intelligenceScope({ ...filters, period: custom ? 'custom' : args.period, start: args.start, end: args.end });
  // Answering for 30 days when someone asked for other dates would look right and be wrong.
  return scope.invalidRange ? { error: 'That period cannot be used. Give start and end as YYYY-MM-DD, with the end no later than today and at most 365 days in all.' } : scope;
}

/** The brand, the period and what may be compared, or the reason there is no answer. */
async function open(args: BrandArgs & PeriodArgs, filters: Record<string, string | undefined> = {}) {
  const scope = readScope(args, filters);
  if ('error' in scope) return scope;
  const found = await findBrand(args);
  if ('error' in found) return found;
  return { ...await contextFor(found.project, scope), name: brandName(found.project.name) };
}
async function contextFor(project: Parameters<typeof scopedContext>[0], scope: IntelligenceScope) {
  const context = { ...await scopedContext(project, scope, true), withoutDirectMessages: true };
  return { context, project, scope: context.scope, baseline: await hasBaseline(context) };
}

const header = (name: string | undefined, scope: IntelligenceScope, baseline?: boolean) => ({
  brand: name, period: { start: scope.start, end: scope.end, time_zone: intelligenceTimeZone, includes_today: scope.end === scope.today,
    ...baseline === undefined ? {} : { compared_with: baseline ? { start: scope.previousStart, end: scope.previousEnd } : null } },
  ...scope.market && scope.market !== 'all' ? { market: marketLabel(scope.market) } : {},
});
const noVideoBaseline = 'YouTube has not been searched for enough of the earlier period yet. Do not report growth in YouTube videos.';
const videoRule = 'YouTube videos are counted, but have no sentiment, themes or interactions here until YouTube approves that use of its data. That is a gap, not a zero.';
const noBaseline = 'Collection started after the earlier period began, so there is nothing fair to compare with. Do not report growth.';

const tone = (entry: Pick<Tally, 'positive' | 'neutral' | 'mixed' | 'negative' | 'unclassified'>) => ({
  positive: entry.positive, neutral: entry.neutral, mixed: entry.mixed, negative: entry.negative, unclassified: entry.unclassified, net_sentiment: round(netSentiment(entry)) });
const counted = (entry: Tally, baseline: boolean) => ({ items: entry.items, ...baseline ? { previous: entry.previous } : {},
  ...entry.interactions === null ? {} : { interactions: entry.interactions }, ...tone(entry) });
const themesOf = (entries: ReturnType<typeof rank>, baseline: boolean, limit: number) => entries.filter(({ label }) => label !== 'other').slice(0, limit)
  .map((entry) => ({ theme: themeLabel(entry.label), theme_id: entry.label, ...counted(entry, baseline) }));

async function brandRow(context: IntelligenceContext & Awaited<ReturnType<typeof scopedContext>>, scope: IntelligenceScope, limit: number) {
  const brand = await snapshotOf(context, scope, 1);
  const { baseline } = brand;
  return {
    brand: brand.name, project_id: brand.project.id, compared_with_previous_period: baseline,
    all: counted(brand.all, baseline && !brand.comparedWithoutVideo), news_articles: counted(brand.article, baseline), social_posts: counted(brand.post, baseline), youtube_videos: counted(brand.video, brand.videoBaseline), comments_and_tags_on_own_handles: counted(brand.audience, baseline),
    themes: themesOf(brand.themes, baseline, limit),
    publications: brand.publications.slice(0, limit).map((entry) => ({ name: entry.label, articles: entry.items })),
    sources: brand.sources.slice(0, limit).map((entry) => ({ source: sourceLabel(entry.label), source_id: entry.label, items: entry.items })),
    handles: brand.handles.map(({ platform, label, url, followers, growth, totals }) => ({ platform, handle: label, url, followers, follower_change: growth, posts_in_period: totals.posts,
      likes: totals.likes, comments: totals.comments, views: totals.views })),
  };
}

const evidenceRow = (row: Awaited<ReturnType<typeof getIntelligenceEvidence>>['rows'][number]) => ({
  id: row.mention_id, type: row.kind === 'audience' ? row.channel : row.kind, source: sourceLabel(row.platform), date: new Date(row.published_at).toISOString(),
  title: row.title, text: row.preview?.slice(0, 360) || null, url: row.url, publication_or_community: row.community,
  // People who comment on a brand's post did not choose to be listed by name.
  author: row.kind === 'audience' && row.channel !== 'tag' ? undefined : row.author,
  sentiment: row.sentiment === 'withheld' ? null : row.sentiment, topics: row.topics, country: row.market ? marketLabel(row.market) : null, language: row.language, interactions: row.interactions,
});

const adFigures = (entry: AdFigures & { roas: number | null; costPerPurchase: number | null; clickRate: number | null; costPerThousand: number | null }) => ({
  spend: round(entry.spend, 0), impressions: entry.impressions, clicks: entry.clicks, purchases: round(entry.purchases), sales_value: round(entry.value, 0), return_on_ad_spend: round(entry.roas, 2),
  cost_per_purchase: round(entry.costPerPurchase, 0), click_rate_pct: round(entry.clickRate, 2), cost_per_1000_impressions: round(entry.costPerThousand, 0) });

export function registerIntelligenceTools(server: McpServer) {
  const info = (name: string) => {
    const { title, description } = INTELLIGENCE_TOOLS.find((tool) => tool.name === name)!;
    return { title, description, annotations: { readOnlyHint: true, openWorldHint: false } };
  };

  server.registerTool('agilitas_brands', { ...info('agilitas_brands'), inputSchema: { ...brandInput, ...periodInput, ...marketInput, ...limitInput(5, 15) } }, async (args) => {
    const limit = args.limit ?? 5;
    const scope = readScope(args, { market: args.market });
    if ('error' in scope) return fail(scope.error);
    const one = args.brand || args.project_id !== undefined ? await findBrand(args) : null;
    if (one && 'error' in one) return fail(one.error);
    const list = one ? [one.project] : (await listBrands()).filter(({ hidden }) => !hidden).map(({ project }) => project);
    const brands = await Promise.all(list.map(async (project) => brandRow({ ...await scopedContext(project, scope, true), withoutDirectMessages: true }, scope, limit)));
    return answer({ ...header(undefined, scope), brands, notes: ['Net sentiment runs from -100 to +100 over classified items. It is automatic.',
      'Where compared_with_previous_period is false, collection started too late to compare. Do not report growth for that brand.', 'Where youtube_videos has no "previous", YouTube’s earlier days are not searched yet, and "all" is not compared either.', videoRule] });
  });

  server.registerTool('agilitas_pr', { ...info('agilitas_pr'), inputSchema: { ...brandInput, ...periodInput, ...marketInput, ...limitInput(10, 25) } }, async (args) => {
    const found = await open(args, { market: args.market });
    if ('error' in found) return fail(found.error);
    const { project, scope, name } = found;
    const baseline = await hasBaseline({ ...found.context, scope: { ...scope, kind: 'article' } });
    const limit = args.limit ?? 10;
    const pr = await withAgilitasScope(scope, () => prIntelligence(project, 30));
    const earlier = <T>(value: T) => baseline ? { previous: value } : {};
    const { positive, neutral, negative, unclassified } = pr.sentiment;
    return answer({
      ...header(name, scope, baseline), editorial_articles: pr.total, ...earlier(pr.previous), press_releases: pr.releases,
      sentiment: { ...pr.sentiment, net_sentiment: round(netSentiment({ positive, neutral, negative, mixed: 0 })) },
      prominence: pr.prominence, outlet_tiers: pr.tiers.map(({ tier, count }) => ({ tier: tier === 'none' ? 'not rated' : tier, articles: count })),
      monthly_visits_of_outlets: { total: pr.outletAudience.sum, outlets_with_a_figure: pr.outletAudience.outlets, outlets: pr.outletAudience.of },
      publications: pr.publications.slice(0, limit).map(({ name: outlet, tier, count, positive: good, negative: bad }) => ({ name: outlet, tier, articles: count, positive: good, negative: bad })),
      topics: pr.topics.slice(0, limit).map(({ name: topic, current, previous }) => ({ topic, articles: current, ...earlier(previous) })),
      share_of_voice: pr.benchmark.map(({ name: entity, own, current, previous, share }) => ({ name: entity, own_brand: own, articles: current, ...earlier(previous), share_pct: round(share) })),
      key_messages: pr.messageMatches.map(({ text, matched }) => ({ message: text, articles: matched })),
      ...pr.one8 ? { who_leads_the_story: { virat_kohli: pr.lead.kohli, one8: pr.lead.brand, unclear: pr.lead.unclear } } : {},
      latest_articles: pr.articles.slice(0, limit).map(({ id, title, url, date, publication, tone: sentiment, release }) => ({ id, title, url, date: date.toISOString(), publication, sentiment, press_release: release || undefined })),
      notes: [...baseline ? [] : [noBaseline], `Copies of one article count once. ${unclassified ? `${unclassified} articles have no sentiment yet.` : ''}`.trim(),
        'Monthly visits are the size of the outlets’ websites, not the number of people who read an article.',
        'Prominence is set by a person who reviews an article. Unclassified means nobody has reviewed it.',
        'Share of voice covers only competitors set up for this brand. One article can name several brands.', 'For more articles use agilitas_search with kind "article".'],
    });
  });

  server.registerTool('agilitas_social', { ...info('agilitas_social'), inputSchema: { ...brandInput, ...periodInput, ...marketInput,
    source: z.string().regex(/^[a-z0-9_-]{1,60}$/).optional().describe('One channel by source_id, e.g. instagram, youtube, reddit'), ...limitInput(8, 25) } }, async (args) => {
    const found = await open(args, { market: args.market, source: args.source });
    if ('error' in found) return fail(found.error);
    const { context, scope, name } = found;
    const { base: baseline, video: videoBaseline } = await baselines(context);
    const limit = args.limit ?? 8;
    const rows = (await getSplitPulse(context, 'platform')).filter(({ kind }) => kind !== 'article');
    const describe = (group: BrandPulseRow[], compared = baseline) => {
      const read = (section: BrandPulseRow['section']) => rank(group.filter((row) => row.section === section));
      return { ...counted(tally(group.filter(({ section }) => section === 'side')), compared), themes: themesOf(read('theme'), compared, limit),
        topics: read('topic').slice(0, limit).map((entry) => ({ topic: entry.label, ...counted(entry, compared) })) };
    };
    const posts = rows.filter(({ kind }) => kind === 'post');
    const videos = rows.filter(({ kind }) => kind === 'video');
    const comments = rows.filter(({ kind }) => kind === 'audience');
    const channels = [...Map.groupBy([...posts, ...videos], ({ detail }) => detail ?? 'unknown')].map(([id, group]) => {
      const read = (section: BrandPulseRow['section']) => rank(group.filter((row) => row.section === section)).slice(0, limit);
      return { channel: sourceLabel(id), source_id: id, ...describe(group, id === 'youtube' ? videoBaseline : baseline),
        most_active_accounts: read('voice').map((entry) => ({ name: entry.label, posts: entry.items, interactions: entry.interactions })),
        communities: read('community').map((entry) => ({ name: entry.label, posts: entry.items })) };
    }).filter(({ items }) => items > 0).sort((a, b) => b.items - a.items);
    return answer({ ...header(name, scope, baseline), public_posts: describe(posts), youtube_videos: describe(videos, videoBaseline), comments_and_tags_on_own_handles: describe(comments), channels,
      notes: [...baseline ? [] : [noBaseline], ...videos.length && !videoBaseline ? [noVideoBaseline] : [], ...videos.length ? [videoRule] : [], 'Interactions are the likes, comments and shares the channel reported. A missing figure was not reported; it is not zero.',
        'Private messages are never included.', 'To read the posts use agilitas_search with kind "post", "video" for YouTube, or "audience" for comments.'] });
  });

  server.registerTool('agilitas_instagram', { ...info('agilitas_instagram'), inputSchema: { ...brandInput, ...periodInput,
    handle: z.string().max(60).optional().describe('One handle, e.g. hoka_ind. Default: every connected handle of the brand'), ...limitInput(5, 25) } }, async (args) => {
    const found = await open(args, { market: 'all' });
    if ('error' in found) return fail(found.error);
    const { project, scope, name } = found;
    const limit = args.limit ?? 5;
    const accounts = await getOwnedInstagramAccounts(project);
    if (!accounts.length) return answer({ ...header(name, scope), handles: [], notes: ['No Instagram handle is connected for this brand.'] });
    const wanted = args.handle?.replace(/^@/, '').toLowerCase();
    const chosen = wanted ? accounts.filter(({ username }) => username?.toLowerCase() === wanted) : accounts;
    if (!chosen.length) return fail(`${name} has no connected handle called "${args.handle}". Handles: ${accounts.map(({ username }) => `@${username ?? 'unnamed'}`).join(', ')}.`);
    const handles = await Promise.all(chosen.map(async ({ accountId, username }) => {
      const [report, comments] = await Promise.all([instagramReport(project, accountId, scope), instagramComments(project, accountId, scope)]);
      const { snapshot, totals, posts } = report;
      const handle = `@${snapshot?.username ?? username ?? 'unnamed'}`;
      if (!snapshot) return { handle, note: 'This handle has not been read yet.' };
      const figure = (metric: Parameters<typeof report.summary>[0]) => {
        const { total, days, average, change: moved } = report.summary(metric);
        return { total, days_with_a_reading: days, daily_average: round(average, 0), change_in_daily_average_pct: change(moved) };
      };
      const [views, adViews] = [report.summary('views'), report.summary('viewsAds')];
      const best = bestOf(posts);
      const oldest = snapshot.posts.flatMap(({ date }) => date ?? []).sort()[0];
      return {
        handle, url: `https://www.instagram.com/${snapshot.username}/`, read_at: snapshot.checkedAt, followers: snapshot.followers, follower_change: report.growth,
        account: { reach: figure('reach'), views: figure('views'), days_in_period: report.length },
        views_split: views.total && adViews.total !== null && adViews.days === views.days ? { from_ads: adViews.total, organic: views.total - adViews.total, ads_share_pct: round(100 * adViews.total / views.total) } : null,
        posts: { count: totals.posts, engagement: totals.engagement, engagement_per_post: round(totals.perPost), engagement_rate_on_reach_pct: round(totals.rate, 2), likes: totals.likes, comments: totals.comments,
          saves: totals.saves, shares: totals.shares, views: totals.views, reels: totals.reels },
        best_format: best.format && { format: best.format.label, posts: best.format.posts, average_engagement: round(best.format.average) },
        best_hour_india_time: best.hour && { hour: best.hour.label, posts: best.hour.posts, average_engagement: round(best.hour.average) },
        top_posts: [...posts].sort((a, b) => (postEngagement(b) ?? -1) - (postEngagement(a) ?? -1)).slice(0, limit).map((post) => ({ caption: post.title.slice(0, 200), url: post.url, date: post.date, format: post.format,
          engagement: postEngagement(post), likes: post.likes, comments: post.comments, saves: post.saves, shares: post.shares, reach: post.reach, views: post.views ?? null })),
        hashtags: hashtagPerformance(posts).slice(0, limit).map(({ tag, posts: used, engagement }) => ({ tag, posts: used, engagement })),
        stories: (({ stories, reach, views: seen, replies, stayed }) => ({ count: stories, reach, views: seen, replies, views_that_did_not_leave_pct: round(stayed) }))(storyTotals(report.stories)),
        comments_received: { items: comments.all.items, ...tone(comments.all) },
        notes: [...snapshot.posts.length >= 50 && oldest && oldest > scope.from ? [`Only the newest 50 posts are kept, so posts before ${oldest.slice(0, 10)} are missing from this period.`] : [],
          ...report.summary('reach').days < report.length ? ['Some days have no account reading, so account totals cover fewer days than the period.'] : []],
      };
    }));
    return answer({ ...header(name, scope), handles, notes: ['Engagement is likes plus comments.', 'Reach added over days or posts counts a person once per day or post, so it is not the number of different people.',
      'Reach and views include ads. Use agilitas_ads for spend.', 'An empty change means the two periods cannot be compared fairly, or the earlier one was close to zero.'] });
  });

  server.registerTool('agilitas_instagram_mentions', { ...info('agilitas_instagram_mentions'), inputSchema: { ...brandInput, ...periodInput, ...marketInput, ...limitInput(10, 30) } }, async (args) => {
    const found = await open(args, { market: args.market });
    if ('error' in found) return fail(found.error);
    const { project, scope, name } = found;
    const limit = args.limit ?? 10;
    const accounts = await getOwnedInstagramAccounts(project);
    const [tagged, snapshots] = await Promise.all([Promise.all(accounts.map(({ accountId }) => instagramTagged(project, accountId, scope))),
      Promise.all(accounts.map(({ accountId }) => getOwnedInstagramSnapshot(project.id, accountId)))]);
    // A post can tag two handles of one brand. The report keeps one entry per post.
    const outside = await instagramOutside(project, scope, tagged.length ? { ...tagged[0], posts: tagged.flatMap(({ posts }) => posts) } : null, snapshots.flatMap((snapshot) => snapshot?.posts ?? []));
    const { summary } = outside;
    const { since } = outside.hashtagPosts;
    return answer({
      ...header(name, scope), handles: accounts.map(({ username }) => `@${username ?? 'unnamed'}`), posts: summary.posts, likes: summary.likes, comments: summary.comments, engagement: summary.engagement, engagement_per_post: round(summary.perPost),
      sentiment: tone(summary.tone), found_by: { tagging_the_handle: summary.tagged, brand_hashtag: summary.hashtag, both: summary.both },
      accounts_posting_most: [...summary.people].sort((a, b) => b.posts - a.posts || (b.engagement ?? 0) - (a.engagement ?? 0)).slice(0, limit),
      top_posts: [...outside.posts].sort((a, b) => (b.engagement ?? -1) - (a.engagement ?? -1)).slice(0, limit).map(({ publishedAt, foundBy, tone: sentiment, title, url, author, followers, likes, comments, engagement }) => ({ caption: title, url, date: publishedAt.toISOString(), found_by: foundBy, sentiment, author, followers, likes, comments, engagement })),
      notes: ['The brand’s own posts and those of the group’s handles are left out.', 'Instagram does not say who wrote a post found through a hashtag, so its author is empty.',
        ...since && since.toISOString() > scope.from ? [`Hashtag posts are collected from ${since.toISOString().slice(0, 10)}, so earlier days hold tagged posts only.`] : [],
        ...accounts.length ? [] : ['No Instagram handle is connected, so tagged posts are unknown.']],
    });
  });

  server.registerTool('agilitas_ads', { ...info('agilitas_ads'), inputSchema: { ...brandInput, ...periodInput, platform: z.enum(['instagram', 'facebook', 'other']).optional().describe('Default: all'),
    campaign: z.string().max(200).optional().describe('Words in the campaign name'), ...limitInput(10, 30) } }, async (args) => {
    const found = await open(args, { market: 'all' });
    if ('error' in found) return fail(found.error);
    const { project, scope, name } = found;
    const limit = args.limit ?? 10;
    let report = await adsReport(project.id, scope, { platform: args.platform });
    if (!report) return answer({ ...header(name, scope), notes: ['No Meta ad account is connected for this brand, so ad spend is unknown. It is not zero.'] });
    let campaign: string | undefined;
    if (args.campaign) {
      const words = args.campaign.toLowerCase();
      const matches = report.campaigns.filter((entry) => entry.name?.toLowerCase().includes(words));
      const picked = matches.find((entry) => entry.name?.toLowerCase() === words) ?? (matches.length === 1 ? matches[0] : undefined);
      if (!picked) return fail(`${matches.length} campaigns match "${args.campaign}" in this period. Campaigns: ${(matches.length ? matches : report.campaigns).slice(0, 15).map((entry) => entry.name).join('; ') || 'none'}.`);
      campaign = picked.name;
      report = (await adsReport(project.id, scope, { platform: args.platform, campaign: picked.id }))!;
    }
    const unread = report.days.filter(({ read }) => !read).length;
    return answer({
      ...header(name, scope), currency: report.currency, campaign, platform: args.platform ?? 'all', totals: adFigures({ ...report.totals, ...report.rates }),
      change_in_daily_average_pct: { spend: change(report.change('spend')), impressions: change(report.change('impressions')), clicks: change(report.change('clicks')), purchases: change(report.change('purchases')), sales_value: change(report.change('value')) },
      previous_return_on_ad_spend: round(report.previousRoas, 2),
      platforms: report.platforms.map((entry) => ({ platform: entry.id, ...adFigures(entry) })),
      campaigns: report.campaigns.slice(0, limit).map((entry) => ({ name: entry.name, ...adFigures(entry) })),
      ads: report.ads.slice(0, limit).map((entry) => ({ name: entry.name, campaign: entry.campaign, status: entry.status, url: entry.url, ...adFigures(entry) })),
      notes: ['Purchases and sales value are what Meta credits to the ads, which can differ from the shop’s own orders.', 'An empty change means the two periods cannot be compared fairly, or the earlier one was close to zero.',
        ...report.totals.spend === 0 ? ['No spend was recorded in the connected ad accounts. The handle’s ads may be paid from another account, so do not say that nothing was spent.'] : [],
        ...unread ? [`${unread} days of this period have not been read yet, so the totals are incomplete.`] : []],
    });
  });

  server.registerTool('agilitas_media_value', { ...info('agilitas_media_value'), inputSchema: { ...brandInput, ...periodInput, ...marketInput } }, async (args) => {
    const found = await open(args, { market: args.market });
    if ('error' in found) return fail(found.error);
    const { project, scope, name } = found;
    const report = await withAgilitasScope(scope, () => emvReport(project.id));
    return answer({
      ...header(name, scope), currency: 'INR', estimated_value: report.emv, estimated_impressions: report.impressions, items: report.items, items_with_measured_reach: report.withRealReach,
      negative_items_valued_at_zero: report.negativeItems, by_source: report.bySource.map(({ source, items, impressions, emv }) => ({ source: sourceLabel(source), items, impressions, value: emv })),
      top_items: report.top.map(({ id, title, source, date, sentiment, impressions, emv }) => ({ id, title, source: sourceLabel(source), date, sentiment, impressions, value: emv })),
      assumptions: { rupees_per_1000_news_views: EMV_ASSUMPTIONS.cpmNews, rupees_per_1000_social_views: round(report.socialCpm.rate, 0), social_rate_comes_from_own_ads: report.socialCpm.paid,
        estimated_value_high: report.emvHigh, duplicate_article_copies_left_out: report.duplicateCopies, estimated_impressions_high: report.impressionsHigh,
        news_article_reach: { formula: 'unique monthly visitors of the outlet (measured, or monthly visits / 5.4 low to / 3.7 high) x India share when known', visits_per_visitor: EMV_ASSUMPTIONS.visitsPerVisitor,
          from_outlet_figures: report.news.outlet, typical_for_tier: report.news.tier, typical_by_tier: report.news.tiers, standard_figure: { ...report.news.flat, reach_each: EMV_ASSUMPTIONS.newsBaseImpressions } }, views_assumed_per_engagement_point_on_other_channels: EMV_ASSUMPTIONS.socialEngagementMultiplier, engagement_point: 'likes + 2 x comments', least_views_per_social_post: EMV_ASSUMPTIONS.socialMinImpressions,
        instagram_views_per_engagement_point: { number: round(report.instagram.rate), basis: { brand: 'measured on this brand’s own posts, without ads', group: 'measured on all connected handles, without ads', assumed: 'assumed' }[report.instagram.basis], own_posts_measured: report.instagram.posts },
        weight: { positive: EMV_ASSUMPTIONS.factorPositive, neutral: EMV_ASSUMPTIONS.factorNeutral, negative: EMV_ASSUMPTIONS.factorNegative } },
      instagram_comparison: { our_handles: report.instagram.own, other_people_using_brand_hashtags: report.instagram.others },
      notes: ['This is an estimate, not money earned or saved. Always say so.', 'In instagram_comparison, our views are real and organic, and other people’s views are estimated. "cost" is what the same views would cost as ads. Our own posts are not earned media and are not in the total.'],
    });
  });

  server.registerTool('agilitas_markets', { ...info('agilitas_markets'), inputSchema: { ...brandInput, ...periodInput,
    kind: z.enum(['article', 'post', 'video', 'audience']).optional().describe('News articles, public posts, YouTube videos, or comments on own handles. Default: all'), ...limitInput(10, 30) } }, async (args) => {
    const found = await open(args, { market: 'all', kind: args.kind });
    if ('error' in found) return fail(found.error);
    const { context, scope, baseline, name } = found;
    const limit = args.limit ?? 10;
    const [byMarket, byLanguage] = await Promise.all([getSplitPulse(context, 'market'), getSplitPulse(context, 'language')]);
    const split = (rows: BrandPulseRow[], label: (id: string) => string) => [...Map.groupBy(rows, ({ detail }) => detail ?? 'unknown')].map(([id, group]) => {
      const read = (section: BrandPulseRow['section']) => rank(group.filter((row) => row.section === section));
      const side = group.filter(({ section }) => section === 'side');
      const basis = read('basis').map((entry) => ({ basis: marketBases[entry.label as MarketBasis] ?? entry.label, items: entry.items }));
      return { name: label(id), id, ...counted(tally(side), baseline), by_type: Object.fromEntries(rank(side).map((entry) => [intelligenceKinds[entry.label as keyof typeof intelligenceKinds], entry.items])),
        themes: themesOf(read('theme'), baseline, 3).map(({ theme, items }) => ({ theme, items })), ...basis.length ? { decided_by: basis } : {} };
    }).filter(({ items }) => items > 0).sort((a, b) => b.items - a.items).slice(0, limit);
    return answer({ ...header(name, scope, baseline), countries: split(byMarket, marketLabel), languages: split(byLanguage, languageLabel),
      notes: [...baseline ? [] : [noBaseline], '"Unconfirmed" means nothing in the item says which country it belongs to. Do not count it as foreign.'] });
  });

  server.registerTool('agilitas_media_relations', { ...info('agilitas_media_relations'), inputSchema: { ...brandInput, ...periodInput,
    topic: z.string().trim().min(1).max(100).optional().describe('Find journalists whose articles contain these words. Default: the brand name'), ...limitInput(15, 50) } }, async (args) => {
    const found = await open(args, { market: 'all' });
    if ('error' in found) return fail(found.error);
    const { project, scope, name } = found;
    const topic = args.topic ?? name;
    const [articles, campaigns, lists] = await Promise.all([withAgilitasScope(scope, () => searchJournalists(project.id, topic)), getCampaigns(project.id), getMediaLists(project.id)]);
    const journalists = uniqueJournalists(articles);
    return answer({
      ...header(name, scope), topic, journalists_found: journalists.length, journalists: journalists.slice(0, args.limit ?? 15),
      campaigns: await Promise.all(campaigns.map(async ({ id, name: title, objective, createdAt }) => {
        const { pitches, placements } = await getCampaignActivity(project.id, id);
        return { name: title, objective, created: createdAt.toISOString().slice(0, 10), pitches_by_status: Object.fromEntries([...Map.groupBy(pitches, ({ status }) => status)].map(([status, group]) => [status, group.length])),
          placements: placements.map(({ title: article, outlet, url, publishedAt }) => ({ title: article, outlet, url, date: publishedAt.toISOString().slice(0, 10) })) };
      })),
      media_lists: lists.map(({ name: list }) => list),
      notes: ['A journalist is listed from the byline of a collected article. Many articles carry no byline, so this list is not complete.', 'Campaigns and placements are those logged by the team, over all dates.'],
    });
  });

  server.registerTool('agilitas_point_of_view', { ...info('agilitas_point_of_view'), inputSchema: { ...brandInput } }, async (args) => {
    const found = await findBrand(args);
    if ('error' in found) return fail(found.error);
    const { facts, pov, reason } = await getPointOfView(found.project.id, 90, 'en');
    const name = brandName(found.project.name);
    if (!pov) return answer({ brand: name, point_of_view: null, reason: reason === 'thin_data' ? 'There are too few items to write one.' : 'None has been written yet. Someone can create it on the Point of View page.' });
    const cited = new Set([...pov.intro, ...pov.blocks, ...pov.counterSignals].flatMap(({ citations }) => citations));
    return answer({ brand: name, written_at: pov.generatedAt, covers: 'The 90 days before it was written', growth_can_be_reported: !facts.collectingSince,
      headline: pov.headline, introduction: pov.intro, arguments: pov.blocks, counter_signals: pov.counterSignals, implications: pov.implications, watch: pov.watch,
      sources: facts.citations.filter(({ id }) => cited.has(id)).map(({ id, title, source, date, url }) => ({ id, title, source: sourceLabel(source), date, url })),
      notes: ['An AI wrote this text from the collected items. Check a claim against its source before using it outside the company.', 'The text is dated. For current figures use the other tools.'] });
  });

  server.registerTool('agilitas_search', { ...info('agilitas_search'), inputSchema: { ...brandInput, ...periodInput, ...marketInput,
    q: z.string().trim().max(180).optional().describe('One word or exact phrase found in the title, text, author or topics'),
    kind: z.enum(['article', 'post', 'video', 'audience']).optional().describe('News articles, public posts, YouTube videos, or comments, replies and tags on own Instagram handles. Default: all'),
    interaction: z.enum(['comments', 'comment', 'reply', 'tag', 'mention']).optional().describe('Only with audience items. "comments" is comments and replies together'),
    source: z.string().regex(/^[a-z0-9_-]{1,60}$/).optional().describe('source_id from another tool, e.g. googlenews, instagram, youtube, reddit'),
    sentiment: z.enum(intelligenceSentiments).optional(), theme: z.enum(themeIds as [string, ...string[]]).optional().describe('theme_id from another tool'),
    topic: z.string().trim().max(100).optional().describe('Exact topic name from another tool'), publication: z.string().trim().max(240).optional().describe('Exact publication or community name'),
    language: z.string().regex(/^(?:[a-z]{2,3}(?:-[a-z]{2,8})?|unknown)$/).optional(), author: z.string().trim().max(240).optional().describe('Exact author name'),
    page: z.number().int().min(1).max(1000).optional(), ...limitInput(20, 50) } }, async (args) => {
    const found = await open(args, { market: args.market, q: args.q, kind: args.interaction ? 'audience' : args.kind, interaction: args.interaction, source: args.source, sentiment: args.sentiment, theme: args.theme,
      topic: args.topic, community: args.publication, language: args.language, author: args.author });
    if ('error' in found) return fail(found.error);
    const { context, scope, name } = found;
    const page = args.page ?? 1;
    const result = await getIntelligenceEvidence(context, { page }, args.limit ?? 20);
    return answer({ ...header(name, scope), total: result.total, page, more: page * result.pageSize < result.total, items: result.rows.map(evidenceRow),
      notes: ['Newest first. Text can be shortened; open the link for the full item.', 'Names of people who comment are left out, and private messages are never included.'] });
  });
}
