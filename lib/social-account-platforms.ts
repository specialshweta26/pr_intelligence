import { instagramGraph } from '@/lib/owned-instagram';

export const socialPlatforms = { instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', x: 'X' } as const;
export type SocialPlatform = keyof typeof socialPlatforms;
export type AccountPost = {
  id: string;
  date: string;
  title: string;
  url?: string;
  likes?: number;
  comments?: number;
  shares?: number;
  views?: number;
  reach?: number;
};
type ProviderAccount = {
  providerId: string;
  label?: string;
  followers?: number;
  posts: AccountPost[];
  issue?: string;
};

export function accountIdentifier(platform: SocialPlatform, raw: string) {
  const value = raw.trim();
  if (platform === 'x') {
    const handle = value.replace(/^(?:https?:\/\/)?(?:www\.)?(?:x|twitter)\.com\//i, '').replace(/[/?#].*$/, '').replace(/^@/, '');
    return /^[a-z0-9_]{1,15}$/i.test(handle) ? handle.toLowerCase() : undefined;
  }
  const id = platform === 'linkedin' ? value.replace(/^urn:li:organization:/i, '') : value;
  return /^\d{3,30}$/.test(id) ? id : undefined;
}

export const measuredCount = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;

function accountPost(post: Omit<AccountPost, 'date'>, date: string | number | undefined) {
  const at = date === undefined ? NaN : new Date(date).valueOf();
  if (!post.id || !Number.isFinite(at)) return [];
  return [{ ...post, title: post.title.trim().slice(0, 350), date: new Date(at).toISOString() }];
}

export class SocialAccountError extends Error {}

async function readProvider<T>(url: URL, token: string, platform: SocialPlatform, headers?: Record<string, string>) {
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...headers },
    signal: AbortSignal.timeout(10_000), cache: 'no-store', redirect: 'error',
  }).catch(() => null);
  if (!response) throw new SocialAccountError(`Could not reach ${socialPlatforms[platform]}. Try again.`);
  if (!response.ok) throw new SocialAccountError(`${socialPlatforms[platform]} returned HTTP ${response.status}. Check the token and account permissions.`);
  const data = await response.json().catch(() => null);
  if (!data || typeof data !== 'object') throw new SocialAccountError(`${socialPlatforms[platform]} returned an invalid response.`);
  return data as T;
}

const apiUrl = (base: string, path: string, params: Record<string, string>) => {
  const url = new URL(path, base);
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  return url;
};

type FacebookPage = { id?: string; name?: string; followers_count?: number };
type FacebookPost = {
  id: string; message?: string; permalink_url?: string; created_time?: string; shares?: { count?: number };
  reactions?: { summary?: { total_count?: number } }; comments?: { summary?: { total_count?: number } };
};

async function readFacebook(id: string, token: string): Promise<ProviderAccount> {
  // Accept either an eligible user token or a Page token scoped to this Page.
  const pages = await instagramGraph<{ data?: { id: string; access_token?: string }[] }>(token, 'me/accounts', { fields: 'id,access_token', limit: 100 });
  const access = pages.data?.data?.find((page) => page.id === id)?.access_token ?? token;
  const [profile, result] = await Promise.all([
    instagramGraph<FacebookPage>(access, id, { fields: 'id,name,followers_count' }),
    instagramGraph<{ data?: FacebookPost[] }>(access, `${id}/published_posts`, {
      fields: 'id,message,permalink_url,created_time,shares,reactions.limit(0).summary(true),comments.limit(0).summary(true)', limit: 50,
    }),
  ]);
  if (!result.data || !Array.isArray(result.data.data)) throw new SocialAccountError(
    `Facebook posts are unavailable${result.issue ? ` (${result.issue})` : ''}. Check this Page ID and its Page token.`);
  return {
    providerId: id, label: profile.data?.name, followers: measuredCount(profile.data?.followers_count),
    posts: result.data.data.flatMap((post) => accountPost({
      id: post.id, title: post.message ?? '', url: post.permalink_url,
      likes: measuredCount(post.reactions?.summary?.total_count), comments: measuredCount(post.comments?.summary?.total_count),
      shares: measuredCount(post.shares?.count),
    }, post.created_time)),
  };
}

type LinkedInPost = { id: string; author?: string; commentary?: string; publishedAt?: number; lifecycleState?: string };
type LinkedInSocial = { reactionSummaries?: Record<string, { count?: number }>; commentSummary?: { count?: number } };

async function readLinkedIn(id: string, token: string): Promise<ProviderAccount> {
  const author = `urn:li:organization:${id}`;
  const headers = { 'LinkedIn-Version': process.env.LINKEDIN_API_VERSION?.trim() || '202606', 'X-Restli-Protocol-Version': '2.0.0' };
  const read = <T>(path: string, params: Record<string,string> = {}) =>
    readProvider<T>(apiUrl('https://api.linkedin.com/rest/', path, params), token, 'linkedin', headers);
  const result = await read<{ elements?: LinkedInPost[] }>('posts', { author, q: 'author', count: '30', sortBy: 'CREATED' });
  if (!Array.isArray(result.elements)) throw new SocialAccountError('LinkedIn did not return a post list.');
  const posts = result.elements.filter((post) => /^urn:li:(share|ugcPost):\d+$/.test(post.id)
    && (!post.author || post.author === author) && (!post.lifecycleState || post.lifecycleState === 'PUBLISHED'));
  const ids = posts.map(({ id }) => encodeURIComponent(id)).join(',');
  const batch = new URL(`https://api.linkedin.com/rest/socialMetadata?ids=List(${ids})`);
  const metadata = posts.length
    ? await readProvider<{ results?: Record<string, LinkedInSocial> }>(batch, token, 'linkedin', headers).catch(() => null)
    : null;
  return {
    providerId: id,
    issue: posts.length && posts.some(({ id }) => !metadata?.results?.[id])
      ? 'LinkedIn did not provide engagement for some posts. Check Social Metadata permissions.' : undefined,
    posts: posts.flatMap((post) => {
      const metrics = metadata?.results?.[post.id];
      const reactions = Object.values(metrics?.reactionSummaries ?? {}).map(({ count }) => measuredCount(count));
      return accountPost({
        id: post.id, title: post.commentary ?? '', url: `https://www.linkedin.com/feed/update/${post.id}`,
        likes: metrics?.reactionSummaries && reactions.every((count) => count !== undefined)
          ? reactions.reduce<number>((total, count) => total + (count ?? 0), 0) : undefined,
        comments: measuredCount(metrics?.commentSummary?.count),
      }, post.publishedAt);
    }),
  };
}

type XProfile = { id: string; username: string; protected?: boolean; public_metrics?: { followers_count?: number } };
type XPost = { id: string; text?: string; created_at?: string; author_id?: string; public_metrics?: {
  like_count?: number; reply_count?: number; retweet_count?: number; impression_count?: number;
} };

async function readX(handle: string, token: string, previousId?: string | null): Promise<ProviderAccount> {
  const read = <T>(path: string, params: Record<string,string>) =>
    readProvider<T>(apiUrl('https://api.x.com/2/', path, params), token, 'x');
  const { data: user } = await read<{ data?: XProfile }>(
    previousId ? `users/${previousId}` : `users/by/username/${handle}`, { 'user.fields': 'public_metrics,protected' },
  );
  if (!user || !/^\d+$/.test(user.id) || !accountIdentifier('x', user.username) || user.protected) {
    throw new SocialAccountError('X did not return a public profile for this handle.');
  }
  const result = await read<{ data?: XPost[]; errors?: unknown[]; meta?: { result_count: number } }>(
    `users/${user.id}/tweets`, { max_results: '50', exclude: 'retweets', 'tweet.fields': 'public_metrics,created_at,author_id' },
  );
  if (!Array.isArray(result.data) && result.meta?.result_count !== 0) throw new SocialAccountError('X did not return a post list.');
  return {
    providerId: user.id, label: `@${user.username}`, followers: measuredCount(user.public_metrics?.followers_count),
    issue: result.errors?.length ? 'X returned partial results.' : undefined,
    posts: (result.data ?? []).filter((post) => post.author_id === user.id && /^\d+$/.test(post.id)).flatMap((post) => {
      const m = post.public_metrics;
      return accountPost({
        id: post.id, title: post.text ?? '', url: `https://x.com/${user.username}/status/${post.id}`,
        likes: measuredCount(m?.like_count), comments: measuredCount(m?.reply_count),
        shares: measuredCount(m?.retweet_count), views: measuredCount(m?.impression_count),
      }, post.created_at);
    }),
  };
}

export function readSocialAccount(platform: Exclude<SocialPlatform, 'instagram'>, identifier: string, token: string, previousId?: string | null) {
  switch (platform) {
    case 'facebook': return readFacebook(identifier, token);
    case 'linkedin': return readLinkedIn(identifier, token);
    case 'x': return readX(identifier, token, previousId);
  }
}
