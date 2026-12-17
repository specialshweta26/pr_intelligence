import { and, desc, eq, gte, lt, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { instagramOwnedAccounts, mentions } from '@/lib/db/schema';
import { postEngagement, type InstagramTagged } from '@/lib/instagram-report';
import { getCoverageProject, projectCoverage } from '@/lib/one8-coverage';

/** Handles the group runs but may not have connected. Their posts are not posts by other people. */
const groupHandles = ['one8world', 'one8globalstore', 'agilitas_sports', 'hoka_ind'];
const tones = ['positive', 'neutral', 'mixed', 'negative'] as const;
type Tone = typeof tones[number] | 'unclassified';
export type OutsidePost = {
  id: string; url: string | null; title: string; author: string | null; followers: number | null; publishedAt: Date;
  likes: number | null; comments: number | null; engagement: number | null; tone: Tone; foundBy: 'tag' | 'hashtag' | 'both';
};

/** The part of an Instagram link that names the post. A Reel has the same one under /p/ and /reel/. */
export const postCode = (url: string | null | undefined) => /instagram\.com\/(?:[^/]+\/)?(?:p|reel|reels|tv)\/([^/?#]+)/i.exec(url ?? '')?.[1] ?? null;
const highest = (a: number | null | undefined, b: number | null | undefined) => a == null ? b ?? null : b == null ? a : Math.max(a, b);
/** Captions often hold lines with a single dot, which say nothing in a list. */
const tidy = (caption: string | null | undefined) => caption?.replace(/\s+/g, ' ').replace(/(?:\s?\.){2,}(?=\s|$)/g, '').trim().slice(0, 160) || 'No caption';
const add = (values: (number | null)[]) => values.reduce<number | null>((sum, value) => value === null ? sum : (sum ?? 0) + value, null);

type Hashtag = { id: string; url: string | null; content: string; publishedAt: Date; likes: number | null; comments: number | null; sentiment: string | null };

/** One list of the posts by other people. A post that tags the handle and also uses a brand hashtag appears once. */
export function mergeOutsidePosts(tagged: InstagramTagged['posts'], hashtags: Hashtag[], own: { codes: Set<string>; handles: Set<string> }) {
  const posts = new Map<string, OutsidePost>();
  const ours = new Set(own.codes);
  for (const post of tagged) {
    const code = postCode(post.url);
    if (post.author && own.handles.has(post.author.toLowerCase())) { if (code) ours.add(code); continue; }
    if (code && ours.has(code)) continue;
    posts.set(code ?? post.id, { id: code ?? post.id, url: post.url ?? null, title: tidy(post.caption), author: post.author, followers: post.followers, publishedAt: post.publishedAt,
      likes: post.likes ?? null, comments: post.comments ?? null, engagement: post.engagement, tone: post.sentiment, foundBy: 'tag' });
  }
  for (const post of hashtags) {
    const id = postCode(post.url) ?? post.id;
    if (ours.has(id)) continue;
    const tone: Tone = tones.find((entry) => entry === post.sentiment) ?? 'unclassified';
    const known = posts.get(id);
    // The figures only grow, so the higher one is the later reading. Hashtag posts are classified by AI, tagged ones by word rules.
    const likes = highest(known?.likes, post.likes);
    const comments = highest(known?.comments, post.comments);
    posts.set(id, { ...known ?? { id, url: post.url, title: tidy(post.content), author: null, followers: null, publishedAt: post.publishedAt },
      likes, comments, engagement: postEngagement({ likes, comments }), tone: known && tone === 'unclassified' ? known.tone : tone, foundBy: known ? 'both' : 'hashtag' });
  }
  return [...posts.values()];
}

export function outsideSummary(posts: OutsidePost[]) {
  const tone = { positive: 0, neutral: 0, mixed: 0, negative: 0, unclassified: 0 };
  for (const post of posts) tone[post.tone]++;
  const measured = posts.filter(({ engagement }) => engagement !== null).length;
  const engagement = add(posts.map((post) => post.engagement));
  const people = [...Map.groupBy(posts.filter(({ author }) => author), ({ author }) => author!)]
    .map(([name, group]) => ({ name, posts: group.length, followers: group[0].followers, engagement: add(group.map((post) => post.engagement)) }));
  const found = (kind: OutsidePost['foundBy']) => posts.filter(({ foundBy }) => foundBy === kind).length;
  return { posts: posts.length, likes: add(posts.map(({ likes }) => likes)), comments: add(posts.map(({ comments }) => comments)), engagement,
    perPost: measured ? engagement! / measured : null, tone, people, tagged: found('tag') + found('both'), hashtag: found('hashtag') + found('both'), both: found('both') };
}

/** Public posts by other people: those that tag the handle, and those found through the brand's hashtags in the chosen market. */
export async function instagramOutside(project: { id: number }, scope: { from: string; to: string; market?: string }, tagged: InstagramTagged | null, ownPosts: { url: string | null }[]) {
  const db = await getDb();
  const [coverage, accounts] = await Promise.all([getCoverageProject(project.id), db.select({ username: instagramOwnedAccounts.username }).from(instagramOwnedAccounts)]);
  const read = (market?: string) => db.select({ id: mentions.externalId, url: mentions.url, content: sql<string>`left(${mentions.content}, 400)`, publishedAt: mentions.publishedAt,
    likes: sql<number | null>`(${mentions.engagement}->>'likes')::float8`, comments: sql<number | null>`(${mentions.engagement}->>'comments')::float8`, sentiment: sql<string | null>`lower(${mentions.sentiment})` })
    .from(mentions).where(and(projectCoverage(coverage, market).where, eq(mentions.source, 'instagram'),
      gte(mentions.publishedAt, new Date(scope.from)), lt(mentions.publishedAt, new Date(scope.to)))).orderBy(desc(mentions.publishedAt));
  const [local, everywhere, [saved]] = await Promise.all([read(scope.market), read('all'),
    db.select({ first: sql<string | null>`min(${mentions.publishedAt})` }).from(mentions).where(and(eq(mentions.projectId, project.id), eq(mentions.source, 'instagram')))]);
  const own = { codes: new Set(ownPosts.flatMap(({ url }) => postCode(url) ?? [])),
    handles: new Set([...groupHandles, ...accounts.flatMap(({ username }) => username?.toLowerCase() ?? [])]) };
  const posts = mergeOutsidePosts(tagged?.posts ?? [], local, own);
  return { posts, summary: outsideSummary(posts), hashtagPosts: { local: local.length, everywhere: everywhere.length, since: saved?.first ? new Date(saved.first) : null } };
}
export type InstagramOutside = Awaited<ReturnType<typeof instagramOutside>>;
