import type { Connector, RawMention } from './types';
import { fetchJson, truncate, publishedDate } from './util';
import { cfg } from '@/lib/connector-config';
import { INSTAGRAM_HASHTAG_LIMIT, normalizeInstagramHashtags } from '@/lib/instagram-watchlist';
import { instagramFormat } from '@/lib/instagram-formats';

const GRAPH = new URL('https://graph.facebook.com/v21.0/');
const PAGE_LIMIT = 50;
const MAX_PAGES = 3;
/** For hashtags that are mostly about the brand. A general one, such as #shoes, would use up Meta's hourly limit. */
const MAX_BRAND_PAGES = 10;
const FIELDS = 'id,caption,permalink,timestamp,like_count,comments_count,media_type';

type IgMedia = {
  id: string; caption?: string; permalink?: string; timestamp?: string;
  like_count?: number; comments_count?: number;
  media_type?: string;
};

type IgPage = { data?: IgMedia[]; paging?: { next?: string } };

export function instagramConnection() {
  const token = cfg('META_ACCESS_TOKEN')?.trim();
  const accountId = cfg('INSTAGRAM_USER_ID')?.trim();
  return token && accountId ? { token, accountId } : null;
}

function metaPageUrl(next: string, hashtagId: string, accountId: string) {
  const url = new URL(next, GRAPH);
  if (url.origin !== GRAPH.origin || url.username || url.password
    || !new RegExp(`^/(?:v[0-9.]+/)?${hashtagId}/recent_media/?$`).test(url.pathname)) {
    throw new Error('Unexpected Instagram pagination link.');
  }
  url.searchParams.delete('access_token');
  url.searchParams.set('user_id', accountId);
  url.searchParams.set('fields', FIELDS);
  url.searchParams.set('limit', String(PAGE_LIMIT));
  return url;
}

/** Repeats a request once after a timeout, a dropped connection or a Meta server error. A refusal (HTTP 4xx) is final. */
async function metaJson<T>(url: string, init: RequestInit): Promise<T> {
  try {
    return await fetchJson<T>(url, init);
  } catch (error) {
    if (error instanceof Error && /^HTTP 4/.test(error.message)) throw error;
    return fetchJson<T>(url, init);
  }
}

/** Meta answers a hashtag above the weekly limit with a plain HTTP 400. The account's own list tells that apart from other refusals. */
async function weeklyLimitReached(accountId: string, init: RequestInit) {
  try {
    const used = await fetchJson<{ data?: unknown[] }>(new URL(`${accountId}/recently_searched_hashtags?limit=${INSTAGRAM_HASHTAG_LIMIT}`, GRAPH).href, init);
    return (used.data?.length ?? 0) >= INSTAGRAM_HASHTAG_LIMIT;
  } catch { return false; }
}

function toMention(media: IgMedia, tag: string): RawMention[] {
  const caption = media.caption?.trim();
  if (!caption) return [];
  const format = instagramFormat(media.media_type, undefined, media.permalink);
  return [{
    source: 'instagram', externalId: media.id, url: media.permalink,
    instagramFormat: format === 'unknown' ? undefined : format,
    content: truncate(caption, 1000), community: `#${tag}`,
    publishedAt: publishedDate(media.timestamp),
    engagement: { likes: media.like_count, comments: media.comments_count },
  }];
}

/**
 * Recent posts of a hashtag, roughly newest first. `relevant` allows more pages while most posts are about the brand.
 * `since` stops at the first page that holds only older posts.
 */
export async function collectInstagramHashtag(tag: string, connection: NonNullable<ReturnType<typeof instagramConnection>>,
  { relevant, since }: { relevant?: (mention: RawMention) => boolean; since?: Date } = {}) {
  const { token, accountId } = connection;
  const init = { headers: { Authorization: `Bearer ${token}` }, redirect: 'error' } as const;
  const seen = new Map<string, IgMedia>();
  let pages = 0;
  let issue: string | undefined;

  try {
    const lookup = new URL('ig_hashtag_search', GRAPH);
    lookup.search = new URLSearchParams({ user_id: accountId, q: tag }).toString();
    const search = await metaJson<{ data?: { id: string }[] }>(lookup.href, init);
    if (!Array.isArray(search.data)) throw new Error('Invalid Instagram hashtag lookup.');
    const hashtagId = search.data[0]?.id;
    if (hashtagId) {
      if (!/^\d+$/.test(hashtagId)) throw new Error('Invalid Instagram hashtag ID.');
      let url: URL | null = metaPageUrl(new URL(`${hashtagId}/recent_media`, GRAPH).href, hashtagId, accountId);
      const maxPages = () => {
        if (!relevant || pages < MAX_PAGES) return MAX_PAGES;
        const about = [...seen.values()].filter((media) => toMention(media, tag).some(relevant)).length;
        return about * 2 > seen.size ? MAX_BRAND_PAGES : MAX_PAGES;
      };
      while (url) {
        const page: IgPage = await metaJson<IgPage>(url.href, init);
        if (!Array.isArray(page.data)) throw new Error('Invalid Instagram media page.');
        pages++;
        const previousCount = seen.size;
        for (const media of page.data.slice(0, PAGE_LIMIT)) {
          if (typeof media.id === 'string' && !seen.has(media.id)) seen.set(media.id, media);
        }
        const next: string | undefined = page.paging?.next;
        const known = since && page.data.length > 0 && page.data.every(({ timestamp }) => timestamp && Date.parse(timestamp) < since.getTime());
        url = next && !known && seen.size > previousCount && pages < maxPages() ? metaPageUrl(next, hashtagId, accountId) : null;
      }
    }
  } catch (error) {
    const http = error instanceof Error ? error.message.match(/^HTTP \d{3}/)?.[0] : undefined;
    issue = http === 'HTTP 400' && !pages && await weeklyLimitReached(accountId, init)
      ? `This Instagram account has used all ${INSTAGRAM_HASHTAG_LIMIT} hashtags Meta allows it in seven days. Connect the brand’s own account, or shorten the lists.`
      : http ? `Meta returned ${http}.`
      : error instanceof Error && error.name === 'TimeoutError' ? 'Meta did not reply in time. The next refresh tries again.'
      : 'Could not complete the Instagram hashtag request.';
  }

  const mentions = [...seen.values()].flatMap((media) => toMention(media, tag));
  return { mentions, found: seen.size, pages, issue };
}

export const instagram: Connector = {
  id: 'instagram',
  label: 'Instagram',
  tier: 'premium',
  enabled: () => Boolean(instagramConnection()),
  disabledReason: 'Requires a Meta access token and Instagram user ID. Add both in Sources.',
  async fetchMentions(query) {
    const connection = instagramConnection();
    if (!connection) return [];
    const tags = normalizeInstagramHashtags(query.anyTerms).slice(0, 6);
    const results = await Promise.all(tags.map((tag) => collectInstagramHashtag(tag, connection)));
    const issue = results[0]?.issue;
    if (issue && results.every((result) => result.issue && !result.pages)) throw new Error(issue);
    return results.flatMap((result) => result.mentions);
  },
};
