import { cfg } from '@/lib/connector-config';
import { getDb } from '@/lib/db';
import { sql } from 'drizzle-orm';
import { youtubeErrorLogs, youtubeQuotaLedger } from '@/lib/db/schema';
import { blockQuota, nextQuotaReset, quotaDay, QuotaError, spend } from './quota';

// The official YouTube Data API v3 only. The key stays on the server and never appears in an error or a log.

export type Transport = (url: string) => Promise<{ status: number; json: () => Promise<unknown> }>;
const live: Transport = async (url) => fetch(url, { signal: AbortSignal.timeout(20_000), cache: 'no-store', headers: { Accept: 'application/json' } });
let transport = live;
/** For tests: answer the API's requests without the network. */
export function setYoutubeTransport(next: Transport | null) { transport = next ?? live; }

export class YoutubeError extends Error {
  constructor(message: string, readonly status: number, readonly reason: string) { super(message); }
}

const BASE = 'https://www.googleapis.com/youtube/v3';
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** The pause before trying again, for tests to shorten. */
export const retryDelays = [1000, 3000, 9000];

type ApiErrorBody = { error?: { message?: string; errors?: { reason?: string }[]; status?: string } };

/**
 * One request. The budget is taken before it is sent. Server errors and per-minute limits are tried again with
 * growing pauses; a used-up daily quota stops every request until it starts again.
 */
export async function youtubeApi<T>(endpoint: 'search' | 'videos' | 'channels' | 'playlistItems' | 'commentThreads' | 'comments',
  params: Record<string, string | number | undefined>, options: { priority: number; windowId?: number; projectId?: number }): Promise<T> {
  const key = cfg('YOUTUBE_API_KEY')?.trim();
  if (!key) throw new YoutubeError('Add a YouTube API key in Settings → Sources → YouTube.', 0, 'noKey');
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) if (value !== undefined && value !== '') query.set(name, String(value));
  query.set('key', key);
  const clean = (text: string) => text.split(key).join('[key]').replace(/<[^>]+>/g, '').slice(0, 400);

  for (let attempt = 0; ; attempt++) {
    // Every try counts against the quota, as YouTube counts it.
    await spend(endpoint === 'search' ? 'search' : 'general', 1, options.priority);
    await note(endpoint, options.projectId, options.windowId);
    let status = 0, reason = 'network', message = '';
    try {
      const response = await transport(`${BASE}/${endpoint}?${query}`);
      status = response.status;
      const body = await response.json().catch(() => null) as (T & ApiErrorBody) | null;
      if (status >= 200 && status < 300 && body) return body;
      reason = body?.error?.errors?.[0]?.reason ?? body?.error?.status ?? `http${status}`;
      message = clean(body?.error?.message ?? `HTTP ${status}`);
    } catch (error) {
      message = clean(error instanceof Error ? error.message : String(error));
    }
    // A used-up daily search limit comes as rateLimitExceeded too. Only its message tells it from a limit per minute.
    if (reason === 'quotaExceeded' || reason === 'dailyLimitExceeded' || (/^(?:rateLimitExceeded|RESOURCE_EXHAUSTED)$/.test(reason) && /\bper day\b/i.test(message))) {
      const until = nextQuotaReset();
      await blockQuota(until);
      await log(endpoint, status, reason, message, options.windowId);
      throw new QuotaError('YouTube says the daily quota is used up.', until);
    }
    const transient = status === 0 || status === 429 || status >= 500 || reason === 'rateLimitExceeded' || reason === 'userRateLimitExceeded' || reason === 'RESOURCE_EXHAUSTED';
    if (transient && attempt < retryDelays.length) { await wait(retryDelays[attempt]); continue; }
    // Comments turned off by the uploader are normal, not a fault.
    if (reason !== 'commentsDisabled') await log(endpoint, status, reason, message, options.windowId);
    throw new YoutubeError(message, status, reason);
  }
}

/** One line a day for each endpoint, brand and search, so the page on collection can say what used the quota. */
async function note(endpoint: string, projectId = 0, windowId = 0) {
  const l = youtubeQuotaLedger;
  await (await getDb()).insert(l).values({ day: quotaDay(), endpoint, projectId, windowId, calls: 1 })
    .onConflictDoUpdate({ target: [l.day, l.endpoint, l.projectId, l.windowId], set: { calls: sql`${l.calls} + 1` } });
}

async function log(endpoint: string, status: number, reason: string, message: string, windowId?: number) {
  await (await getDb()).insert(youtubeErrorLogs).values({ endpoint, status, reason, message, windowId }).catch(() => {});
}

// The parts of each response the engine reads.
export type SearchPage = { items?: { id?: { videoId?: string }; snippet?: { publishedAt?: string } }[]; nextPageToken?: string };
export type VideoItem = {
  id: string;
  snippet?: { title?: string; description?: string; tags?: string[]; channelId?: string; channelTitle?: string; publishedAt?: string;
    defaultAudioLanguage?: string; defaultLanguage?: string; liveBroadcastContent?: string; thumbnails?: Record<string, { url?: string }> };
  contentDetails?: { duration?: string; regionRestriction?: { allowed?: string[]; blocked?: string[] } };
  status?: { privacyStatus?: string };
  /** YouTube stopped filling the place in for most videos; what it does return is kept. */
  recordingDetails?: { locationDescription?: string; location?: { latitude?: number; longitude?: number } };
  statistics?: { viewCount?: string; likeCount?: string; commentCount?: string };
};
export type ChannelItem = { id: string; brandingSettings?: { channel?: { country?: string; keywords?: string; defaultLanguage?: string } }; snippet?: { title?: string; customUrl?: string; description?: string; country?: string; defaultLanguage?: string; thumbnails?: Record<string, { url?: string }> }; contentDetails?: { relatedPlaylists?: { uploads?: string } } };
export type PlaylistPage = { items?: { contentDetails?: { videoId?: string; videoPublishedAt?: string } }[]; nextPageToken?: string };
type CommentSnippet = { textOriginal?: string; textDisplay?: string; authorDisplayName?: string; authorChannelId?: { value?: string }; likeCount?: number; publishedAt?: string; updatedAt?: string; parentId?: string };
export type CommentItem = { id: string; snippet?: CommentSnippet };
export type ThreadPage = { items?: { snippet?: { topLevelComment?: CommentItem; totalReplyCount?: number }; replies?: { comments?: CommentItem[] } }[]; nextPageToken?: string };
export type CommentPage = { items?: CommentItem[]; nextPageToken?: string };
