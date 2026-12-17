import { and, desc, eq, gte, lt, notInArray, or } from 'drizzle-orm';
import { coverageDuplicates, coverageUrl, eventSourceBreakdown, groupBrandEvents, isNewsWrapper, type EventCoverageItem } from '@/lib/brand-events';
import { latestCoverageReview } from '@/lib/coverage-decision';
import { getDb } from '@/lib/db';
import { coverageReviews, mentions, type projects } from '@/lib/db/schema';
import { compiledQueryCondition, projectCoverage } from '@/lib/one8-coverage';
import { getOwnedInstagramAccounts, getOwnedInstagramSnapshot } from '@/lib/owned-instagram';
import { isPressRelease, nonEditorialSources, publicationName } from '@/lib/pr-intelligence';
import type { AgilitasScope } from '@/lib/agilitas-scope';

export const articleMarkets = { india: 'India-specific', global: 'Global / other markets', unclear: 'Market unclear' } as const;
export type ArticleMarket = keyof typeof articleMarkets;
const indiaPlaces = /\b(?:india|indian|new delhi|delhi|mumbai|bombay|bengaluru|bangalore|hyderabad|chennai|kolkata|pune|gurugram|gurgaon|noida|ahmedabad|jaipur|kerala|maharashtra|karnataka)\b/i;
const indiaCurrency = /₹\s*\d|\b(?:INR|Rs\.)\s*\d/i;
const globalMarkets = /\b(?:worldwide|globally|(?:global|international) (?:rollout|launch|market|expansion|sales|revenue|release)|united states|u\.s|usa|united kingdom|u\.k|london|europe(?:an)?|australia(?:n)?|canada|canadian|singapore|japan(?:ese)?|china|dubai|france|germany|new york|california|boston|los angeles)\b/i;
const indiaHandle = /(?:_ind|_india|\.india)$/i;
const hoka = /\bhoka\b/i;
const agilitas = /\bagilitas\b/i;
const hokaIndiaLaunch = 'Hoka’s India market launch with Agilitas';

export function classifyArticleMarket(title: string, excerpt: string) {
  const indiaSignal = (value: string) => value.match(indiaPlaces)?.[0] ?? value.match(indiaCurrency)?.[0];
  const headlineIndia = indiaSignal(title);
  if (headlineIndia) return { market: 'india', signal: headlineIndia } as const;
  const headlineGlobal = title.match(globalMarkets)?.[0];
  if (headlineGlobal) return { market: 'global', signal: headlineGlobal } as const;
  const leadIndia = indiaSignal(excerpt);
  if (leadIndia) return { market: 'india', signal: leadIndia } as const;
  const leadGlobal = excerpt.match(globalMarkets)?.[0];
  return leadGlobal ? { market: 'global', signal: leadGlobal } as const
    : { market: 'unclear', signal: null } as const;
}

function storyText(item: EventCoverageItem) {
  const { title, content, community } = item.mention;
  const suffix = community ? ` - ${community}` : '';
  const titleText = title && suffix && title.toLowerCase().endsWith(suffix.toLowerCase())
    ? title.slice(0, -suffix.length) : title ?? '';
  // Google News often repeats the headline and appends the outlet to the short description.
  const description = !content || content.startsWith(titleText) && content.length < titleText.length + 100
    ? '' : content.slice(0, 480);
  return { title: titleText, excerpt: description || item.mention.articleText?.slice(0, 650) || '' };
}

function hokaEventName(title: string, excerpt: string) {
  const text = `${title} ${excerpt}`;
  return hoka.test(text) && agilitas.test(text) && /\b(?:enter(?:s|ed|ing)?|entry|launch(?:es|ed|ing)?|debut(?:s|ed)?|brings?)\b/i.test(title)
    && /\b(?:india|indian market)\b/i.test(title) && !/\b(?:shoe|sneaker|store|outlet|collection|model|pop-up|marathon)\b/i.test(title)
    ? hokaIndiaLaunch : undefined;
}

type Project = typeof projects.$inferSelect;
type ArticleEvidence = EventCoverageItem & { market: ArticleMarket; signal: string | null; coverage: 'brand' | 'joint' | 'partner' };

async function marketArticles(project: Project, scope: AgilitasScope, hokaProject: boolean) {
  const db = await getDb();
  // This page sorts stories by market itself, so it reads every country.
  const coverage = projectCoverage(project, 'all');
  const partnerQueries = hokaProject ? coverage.queries.filter(({ anchor }) =>
    anchor.length && anchor.every((term) => /^agilitas(?: sports)?$/i.test(term))) : [];
  const partnerCondition = partnerQueries.length ? or(...partnerQueries.map(compiledQueryCondition)) : undefined;
  const rows = await db.select({ mention: mentions, review: coverageReviews }).from(mentions)
    .leftJoin(coverageReviews, eq(coverageReviews.mentionId, mentions.id))
    .where(and(eq(mentions.projectId, project.id), eq(mentions.kind, 'article'),
      notInArray(mentions.source, nonEditorialSources),
      gte(mentions.publishedAt, new Date(scope.from)), lt(mentions.publishedAt, new Date(scope.to)),
      scope.source ? eq(mentions.source, scope.source) : undefined,
      or(coverage.where, partnerCondition)))
    .orderBy(desc(mentions.publishedAt), desc(mentions.id));
  return coverageDuplicates(rows).flatMap((copies): ArticleEvidence[] => {
    const review = latestCoverageReview(copies);
    if (review?.decision === 'excluded') return [];
    const item = copies.find(({ mention }) => mention.url && !isNewsWrapper(mention.url)) ?? copies[0];
    if (copies.some(({ mention }) => isPressRelease(mention, review))) return [];
    const evidence = { ...item, review, lead: 'unclear' as const };
    const { title, excerpt } = storyText(evidence);
    const partner = hokaProject && agilitas.test(`${title} ${excerpt}`);
    const namesHoka = hoka.test(`${title} ${excerpt}`);
    return [{ ...evidence, ...classifyArticleMarket(title, excerpt), eventName: hokaProject ? hokaEventName(title, excerpt) : undefined,
      coverage: partner ? namesHoka ? 'joint' : 'partner' : 'brand' }];
  });
}

async function marketInstagram(project: Project, scope: AgilitasScope, hokaProject: boolean) {
  if (scope.source && scope.source !== 'instagram') return [];
  const db = await getDb();
  const [listening, accounts] = await Promise.all([
    db.select({ mention: mentions, review: coverageReviews }).from(mentions)
      .leftJoin(coverageReviews, eq(coverageReviews.mentionId, mentions.id))
      .where(and(projectCoverage(project, 'all').where, eq(mentions.source, 'instagram'), eq(mentions.kind, 'post'),
        gte(mentions.publishedAt, new Date(scope.from)), lt(mentions.publishedAt, new Date(scope.to)))),
    getOwnedInstagramAccounts(project),
  ]);
  const snapshots = await Promise.all(accounts.map(({ accountId }) => getOwnedInstagramSnapshot(project.id, accountId)));
  const posts: EventCoverageItem[] = listening
    .filter(({ mention }) => classifyArticleMarket(mention.title ?? '', mention.content.slice(0, 650)).market === 'india')
    .map(({ mention, review }) => ({ mention, review, lead: 'unclear' }));
  const ownedPosts = snapshots.flatMap((snapshot) => {
    if (!snapshot) return [];
    const items = snapshot.posts.filter((post) => post.date && post.date >= scope.from && post.date < scope.to
      && (indiaHandle.test(snapshot.username) || classifyArticleMarket('', post.title).market === 'india'));
    return items.map((post) => ({ snapshot, post }));
  });
  for (const [index, { snapshot, post }] of ownedPosts.entries()) {
    const match = listening.find(({ mention }) => mention.externalId === post.id
      || post.url && coverageUrl(mention.url) === coverageUrl(post.url));
    const caption = match && match.mention.content.length > post.title.length ? match.mention.content : post.title;
    const engagement = {
      likes: post.likes ?? match?.mention.engagement?.likes, comments: post.comments ?? match?.mention.engagement?.comments,
      shares: post.shares ?? match?.mention.engagement?.shares, views: post.views ?? match?.mention.engagement?.views,
    };
    // Owned posts are evidence records from Meta, with no mention ID unless
    // the same post was also collected by Listening.
    const mention = match?.mention ? {
      ...match.mention, content: caption, engagement, author: snapshot.username, authorHandle: `@${snapshot.username}`,
    } : {
      id: -index - 1, kind: 'post' as const, source: 'instagram', externalId: post.id, url: post.url,
      title: null, content: caption, articleText: null, author: snapshot.username, authorHandle: `@${snapshot.username}`,
      community: null, publishedAt: new Date(post.date!), fetchedAt: new Date(snapshot.checkedAt),
      language: null, storyId: null, sentiment: null, relevance: null, relevanceReason: null, topics: null,
      engagement, country: null,
    };
    const existing = posts.findIndex(({ mention: row }) => row.id === mention.id || row.externalId === mention.externalId);
    const item = { mention, review: match?.review, owned: true, lead: 'unclear' as const,
      eventName: hokaProject ? hokaEventName(post.title, caption) : undefined };
    if (existing >= 0) posts[existing] = item;
    else posts.push(item);
  }
  return coverageDuplicates(posts).flatMap((copies) => latestCoverageReview(copies)?.decision === 'excluded'
    ? [] : [copies.find(({ owned }) => owned) ?? copies[0]]);
}

export async function marketCoverage(project: Project, scope: AgilitasScope) {
  const hokaProject = /^hoka\b/i.test(project.name);
  const [articles, instagram] = await Promise.all([marketArticles(project, scope, hokaProject), marketInstagram(project, scope, hokaProject)]);
  const india = articles.filter(({ market }) => market === 'india');
  const launchArticles = hokaProject ? india.filter(({ eventName }) => eventName === hokaIndiaLaunch) : [];
  const marketPosts = instagram.map((post) => {
    const { mention } = post;
    const text = `${mention.title ?? ''} ${mention.content}`;
    // Link the official local handle’s explicit India teaser to the documented launch.
    // A nearby product or lifestyle post needs its own story evidence.
    const launchTeaser = post.owned && indiaHandle.test(mention.author ?? '') && /\bindia\b/i.test(text)
      && /\b(?:launch(?:es|ing)?|coming soon|almost time to fly|early access|we(?:’|')re here)\b/i.test(text)
      && launchArticles.some((article) => Math.abs(article.mention.publishedAt.getTime() - mention.publishedAt.getTime()) <= 7 * 86_400_000);
    return launchTeaser ? { ...post, eventName: hokaIndiaLaunch } : post;
  });
  const items = [...india, ...marketPosts];
  const events = groupBrandEvents(items, { subjectTerms: hokaProject ? ['Hoka', 'Hoka One One', 'Agilitas Sports', 'India'] : [project.name, ...project.keywords] });
  const grouped = new Set(events.flatMap(({ items }) => items.map(({ mention }) => mention.id)));
  return { articles, india, instagram, events, sources: eventSourceBreakdown(items), ungrouped: items.filter(({ mention }) => !grouped.has(mention.id)),
    hokaProject, partnerArticles: articles.filter(({ coverage }) => coverage !== 'brand').length };
}

export function marketPublication(article: ArticleEvidence) {
  return publicationName(article.mention);
}
