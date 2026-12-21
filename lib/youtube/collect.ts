import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import {
  mentions, youtubeBrandChannels, youtubeBrandSettings, youtubeBrandVideos, youtubeChannels, youtubeCollectionJobs, youtubeCollectionWindows,
  youtubeDiscoveryLogs, youtubeKeywordGroups, youtubeVideos, youtubeVideoStatistics,
} from '@/lib/db/schema';
import { youtubeApi, YoutubeError, type ChannelItem, type PlaylistPage, type SearchPage, type VideoItem } from './api';
import { channelRow } from './enrich';
import { QuotaError } from './quota';
import { judge, type BrandRules } from './relevance';
import { youtubeSettings, type YoutubeSettings } from './settings';
import { istDay, rfc3339, searchQueries, splitWindow } from './windows';

type Window = typeof youtubeCollectionWindows.$inferSelect;
export type VideoRow = typeof youtubeVideos.$inferInsert;

/** The source of videos the app already had before this engine. */
export const EARLIER = 'earlier';

const num = (value: string | undefined) => value === undefined ? null : Number(value);
/** PT1H2M3S in seconds. */
export function duration(iso: string | undefined) {
  const m = iso?.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  return m ? Number(m[1] ?? 0) * 86400 + Number(m[2] ?? 0) * 3600 + Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0) : null;
}

export function videoRow(item: VideoItem, now = new Date()): VideoRow | null {
  const s = item.snippet;
  const publishedAt = new Date(s?.publishedAt ?? '');
  if (!s || Number.isNaN(publishedAt.getTime())) return null;
  const t = s.thumbnails;
  return {
    videoId: item.id, channelId: s.channelId ?? null, channelTitle: s.channelTitle ?? null, title: s.title ?? '(no title)',
    description: s.description?.slice(0, 5000) ?? null, tags: s.tags?.slice(0, 60) ?? null, thumbnail: (t?.medium ?? t?.high ?? t?.default)?.url ?? null,
    publishedAt, durationSeconds: duration(item.contentDetails?.duration), liveStatus: s.liveBroadcastContent ?? null,
    language: (s.defaultAudioLanguage ?? s.defaultLanguage)?.slice(0, 2) ?? null, defaultLanguage: s.defaultLanguage ?? null, audioLanguage: s.defaultAudioLanguage ?? null,
    regionAllowed: item.contentDetails?.regionRestriction?.allowed ?? null, regionBlocked: item.contentDetails?.regionRestriction?.blocked ?? null, privacy: item.status?.privacyStatus ?? null,
    recordingPlace: item.recordingDetails?.locationDescription || null, recordingLatitude: item.recordingDetails?.location?.latitude ?? null, recordingLongitude: item.recordingDetails?.location?.longitude ?? null,
    statusReadAt: now,
    views: num(item.statistics?.viewCount), likes: num(item.statistics?.likeCount), comments: num(item.statistics?.commentCount), refreshedAt: now,
  };
}

/** Details of up to 50 videos in one call, which costs 1 unit. Videos YouTube no longer returns are gone or private. */
export async function readVideos(ids: string[], priority: number, windowId?: number, projectId?: number) {
  const out: VideoItem[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    const page = await youtubeApi<{ items?: VideoItem[] }>('videos', { part: 'snippet,contentDetails,statistics,status,recordingDetails', id: ids.slice(i, i + 50).join(','), maxResults: 50 }, { priority, windowId, projectId });
    out.push(...page.items ?? []);
  }
  return out;
}

/** Save videos once, by YouTube video id. Returns the ones that were new. */
export async function saveVideos(rows: VideoRow[]) {
  if (!rows.length) return new Set<string>();
  const saved = await (await getDb()).insert(youtubeVideos).values(rows).onConflictDoUpdate({
    target: youtubeVideos.videoId,
    set: {
      channelId: sql`excluded.channel_id`, channelTitle: sql`excluded.channel_title`, title: sql`excluded.title`, description: sql`excluded.description`,
      tags: sql`excluded.tags`, thumbnail: sql`excluded.thumbnail`, durationSeconds: sql`excluded.duration_seconds`, liveStatus: sql`excluded.live_status`,
      language: sql`excluded.language`, defaultLanguage: sql`excluded.default_language`, audioLanguage: sql`excluded.audio_language`, regionAllowed: sql`excluded.region_allowed`, regionBlocked: sql`excluded.region_blocked`,
      privacy: sql`excluded.privacy`, recordingPlace: sql`excluded.recording_place`, recordingLatitude: sql`excluded.recording_latitude`, recordingLongitude: sql`excluded.recording_longitude`, statusReadAt: sql`excluded.status_read_at`, views: sql`excluded.views`, likes: sql`excluded.likes`, comments: sql`excluded.comments`,
      refreshedAt: sql`excluded.refreshed_at`, lastSeenAt: sql`now()`,
    },
  }).returning({ videoId: youtubeVideos.videoId, isNew: sql<boolean>`(xmax = 0)` });
  const day = istDay(new Date());
  await (await getDb()).insert(youtubeVideoStatistics).values(rows.map(({ videoId, views, likes, comments }) => ({ videoId, day, views, likes, comments })))
    .onConflictDoUpdate({ target: [youtubeVideoStatistics.videoId, youtubeVideoStatistics.day], set: { views: sql`excluded.views`, likes: sql`excluded.likes`, comments: sql`excluded.comments` } });
  return new Set(saved.filter(({ isNew }) => isNew).map(({ videoId }) => videoId));
}

export async function brandRules(projectId: number): Promise<BrandRules> {
  const db = await getDb();
  const [[settings], groups, channels] = await Promise.all([
    db.select().from(youtubeBrandSettings).where(eq(youtubeBrandSettings.projectId, projectId)),
    db.select().from(youtubeKeywordGroups).where(and(eq(youtubeKeywordGroups.projectId, projectId), eq(youtubeKeywordGroups.active, true))),
    db.select().from(youtubeBrandChannels).where(and(eq(youtubeBrandChannels.projectId, projectId), eq(youtubeBrandChannels.status, 'active'))),
  ]);
  return { groups, excludeTerms: settings?.excludeTerms ?? [], contextTerms: settings?.contextTerms ?? [], channels: new Map(channels.map((row) => [row.channelId, row.role])) };
}

/**
 * Link videos to a brand with the reason they match. A person's decision (approved or rejected) is never changed.
 * Relevant videos also join the brand's mentions, so every other page of the app shows them.
 */
export async function attribute(projectId: number, rows: (typeof youtubeVideos.$inferSelect)[], source: string, windowId: number | null, rules: BrandRules, settings: YoutubeSettings) {
  const db = await getDb();
  if (!rows.length) return { newToBrand: 0, relevant: 0 };
  const values = rows.map((video) => {
    const verdict = judge(video, rules);
    return {
      projectId, videoId: video.videoId, category: verdict.category, relevant: verdict.relevant, reason: verdict.reason,
      matchedGroups: verdict.matchedGroups, matchedTerms: verdict.matchedTerms, sources: [source],
      review: verdict.needsReview ? 'pending' : 'auto', firstWindowId: windowId,
    };
  });
  const byPerson = sql`${youtubeBrandVideos.review} in ('approved', 'rejected')`;
  const saved = await db.insert(youtubeBrandVideos).values(values).onConflictDoUpdate({
    target: [youtubeBrandVideos.projectId, youtubeBrandVideos.videoId],
    set: {
      category: sql`case when ${byPerson} then ${youtubeBrandVideos.category} else excluded.category end`,
      relevant: sql`case when ${byPerson} then ${youtubeBrandVideos.relevant} else excluded.relevant end`,
      reason: sql`case when ${byPerson} then ${youtubeBrandVideos.reason} else excluded.reason end`,
      review: sql`case when ${byPerson} then ${youtubeBrandVideos.review} else excluded.review end`,
      matchedGroups: sql`excluded.matched_groups`, matchedTerms: sql`excluded.matched_terms`,
      sources: sql`(select jsonb_agg(distinct x) from jsonb_array_elements_text(${youtubeBrandVideos.sources} || excluded.sources) as x)`,
      lastSeenAt: sql`now()`, timesSeen: sql`${youtubeBrandVideos.timesSeen} + 1`,
    },
  }).returning({ videoId: youtubeBrandVideos.videoId, relevant: youtubeBrandVideos.relevant, isNew: sql<boolean>`(xmax = 0)` });
  await syncMentions(projectId, saved.map(({ videoId }) => videoId), settings);
  return { newToBrand: saved.filter(({ isNew }) => isNew).length, relevant: saved.filter(({ relevant }) => relevant).length };
}

/** Apply a brand's present rules to its stored videos, after its keywords or channels change. A person's decisions stay. */
export async function rejudge(projectId: number) {
  const db = await getDb();
  const [rules, settings, rows] = await Promise.all([brandRules(projectId), youtubeSettings(),
    db.select({ video: youtubeVideos }).from(youtubeBrandVideos).innerJoin(youtubeVideos, eq(youtubeVideos.videoId, youtubeBrandVideos.videoId))
      .where(and(eq(youtubeBrandVideos.projectId, projectId), sql`${youtubeBrandVideos.review} in ('auto', 'pending')`))]);
  for (const { video } of rows) {
    const { needsReview, ...verdict } = judge(video, rules);
    await db.update(youtubeBrandVideos).set({ ...verdict, review: needsReview ? 'pending' : 'auto' }).where(and(eq(youtubeBrandVideos.projectId, projectId), eq(youtubeBrandVideos.videoId, video.videoId)));
  }
  await syncMentions(projectId, rows.map(({ video }) => video.videoId), settings);
  return rows.length;
}

/** Relevant videos as mentions, dated when they were published. Others are taken out. */
export async function syncMentions(projectId: number, videoIds: string[], settings: YoutubeSettings) {
  if (!videoIds.length) return;
  const db = await getDb();
  const rows = await db.select({ video: youtubeVideos, relevant: youtubeBrandVideos.relevant, review: youtubeBrandVideos.review, sources: youtubeBrandVideos.sources }).from(youtubeBrandVideos)
    .innerJoin(youtubeVideos, eq(youtubeVideos.videoId, youtubeBrandVideos.videoId))
    .where(and(eq(youtubeBrandVideos.projectId, projectId), inArray(youtubeBrandVideos.videoId, videoIds)));
  // The rest of the app keeps 90 days; older videos stay on the YouTube pages.
  const keep = rows.filter(({ relevant, video }) => relevant && video.publishedAt.getTime() > Date.now() - 90 * 86_400_000).map(({ video }) => ({
    projectId, source: 'youtube', kind: 'post' as const, externalId: video.videoId, url: `https://www.youtube.com/watch?v=${video.videoId}`,
    title: video.title, content: (video.description || video.title).slice(0, 2000), author: video.channelTitle, community: video.channelTitle,
    publishedAt: video.publishedAt, language: video.language,
    // Figures join the app's totals and media value only once such use is approved (see YoutubeSettings).
    ...(settings.derivedAnalysisApproved ? {
      engagement: { views: video.views ?? 0, likes: video.likes ?? 0, comments: video.comments ?? 0 }, reach: video.views === null ? null : Math.round(video.views),
      engagementScore: (video.likes ?? 0) + 2 * (video.comments ?? 0) + (video.views ?? 0) / 200,
    } : { engagement: null, reach: null, engagementScore: 0 }),
  }));
  if (keep.length) {
    await db.insert(mentions).values(keep).onConflictDoUpdate({
      target: [mentions.projectId, mentions.source, mentions.externalId],
      set: { title: sql`excluded.title`, content: sql`excluded.content`, author: sql`excluded.author`, community: sql`excluded.community`,
        publishedAt: sql`excluded.published_at`, engagement: sql`excluded.engagement`, reach: sql`excluded.reach`, engagementScore: sql`excluded.engagement_score` },
    });
  }
  // A video that was in the app before this engine is only taken out by a person.
  const drop = rows.filter(({ relevant, review, sources }) => !relevant && (review === 'rejected' || !sources.includes(EARLIER))).map(({ video }) => video.videoId);
  if (drop.length) {
    await db.delete(mentions).where(and(eq(mentions.projectId, projectId), eq(mentions.source, 'youtube'), isNull(mentions.importFileId), inArray(mentions.externalId, drop)));
  }
}

/** Save one page's videos and everything that follows from them. Safe to run twice: the same page changes nothing. */
async function savePage(window: Window, kind: string, ids: string[], rules: BrandRules, settings: YoutubeSettings) {
  const db = await getDb();
  const unique = [...new Set(ids)];
  if (!unique.length) return { newVideos: 0, newToBrand: 0 };
  const items = await readVideos(unique, window.priority, window.id, window.projectId);
  // The dates asked for are only a request: a video's own publish time decides whether it belongs here.
  const rows = items.map((item) => videoRow(item)).filter((row) => row !== null)
    .filter(({ publishedAt }) => publishedAt >= window.startAt && publishedAt < window.endAt);
  const fresh = await saveVideos(rows);
  const videos = await db.select().from(youtubeVideos).where(inArray(youtubeVideos.videoId, rows.map(({ videoId }) => videoId)));
  const source = window.channelId ? 'channel' : kind;
  const { newToBrand } = await attribute(window.projectId, videos, source, window.id, rules, settings);
  await db.insert(youtubeDiscoveryLogs).values(videos.map(({ videoId }) => ({ windowId: window.id, projectId: window.projectId, videoId, source, newVideo: fresh.has(videoId) })));
  await suggestChannels(window.projectId, videos.map(({ channelId }) => channelId).filter((id) => id !== null));
  return { newVideos: fresh.size, newToBrand };
}

/** A channel that published two or more relevant videos is suggested for watching. A person decides. */
async function suggestChannels(projectId: number, channelIds: string[]) {
  if (!channelIds.length) return;
  const db = await getDb();
  const counts = await db.select({ channelId: youtubeVideos.channelId, title: sql<string>`max(${youtubeVideos.channelTitle})`, n: sql<number>`count(*)`.mapWith(Number) })
    .from(youtubeBrandVideos).innerJoin(youtubeVideos, eq(youtubeVideos.videoId, youtubeBrandVideos.videoId))
    .where(and(eq(youtubeBrandVideos.projectId, projectId), eq(youtubeBrandVideos.relevant, true), inArray(youtubeVideos.channelId, [...new Set(channelIds)])))
    .groupBy(youtubeVideos.channelId);
  for (const { channelId, title, n } of counts) {
    if (!channelId || n < 2) continue;
    await db.insert(youtubeChannels).values({ channelId, title }).onConflictDoNothing();
    await db.insert(youtubeBrandChannels).values({ projectId, channelId, status: 'suggested', relevantVideos: n }).onConflictDoUpdate({
      target: [youtubeBrandChannels.projectId, youtubeBrandChannels.channelId], set: { relevantVideos: n },
    });
  }
}

const set = async (id: number, change: Partial<typeof youtubeCollectionWindows.$inferInsert>) =>
  (await getDb()).update(youtubeCollectionWindows).set(change).where(eq(youtubeCollectionWindows.id, id));

const MAX_ATTEMPTS = 6;
const EXTRA = 5;

/** A window still too full at its shortest is searched again in other orders and one keyword group at a time. These extras never split or add more. */
async function searchAgain(window: Window) {
  const db = await getDb();
  const extra = (query: string | null, groupIds: number[], orderBy: string) => ({
    jobId: window.jobId, projectId: window.projectId, groupIds, query, region: window.region, orderBy, priority: EXTRA, day: window.day, startAt: window.startAt, endAt: window.endAt, parentId: window.id,
  });
  const rows = ['relevance', 'date', 'viewCount'].filter((order) => order !== window.orderBy).map((order) => extra(window.query, window.groupIds, order));
  if (window.groupIds.length > 1) {
    const [groups, [brand], settings] = await Promise.all([
      db.select().from(youtubeKeywordGroups).where(inArray(youtubeKeywordGroups.id, window.groupIds)),
      db.select().from(youtubeBrandSettings).where(eq(youtubeBrandSettings.projectId, window.projectId)), youtubeSettings(),
    ]);
    for (const group of groups) for (const { query } of searchQueries([group], brand?.excludeTerms ?? [], settings.termsPerSearch)) rows.push(extra(query, [group.id], 'relevance'));
  }
  await db.insert(youtubeCollectionWindows).values(rows);
}

/** Work through one window until it is finished, split, out of quota or failed. The page token is saved after every page. */
export async function processWindow(window: Window, now = () => new Date()): Promise<Window['status']> {
  const settings = await youtubeSettings();
  const rules = await brandRules(window.projectId);
  const [job] = await (await getDb()).select({ kind: youtubeCollectionJobs.kind }).from(youtubeCollectionJobs).where(eq(youtubeCollectionJobs.id, window.jobId));
  await set(window.id, { status: 'running', startedAt: now(), attempts: window.attempts + 1, error: null });
  let { pageToken, pages, results, newVideos, newToBrand } = window;
  try {
    const playlist = window.channelId ? await uploadsPlaylist(window.channelId, window.priority, window.projectId) : null;
    for (;;) {
      let ids: string[], next: string | undefined, reachedStart = false;
      if (window.channelId) {
        const page = await youtubeApi<PlaylistPage>('playlistItems', { part: 'contentDetails', playlistId: playlist!, maxResults: 50, pageToken: pageToken ?? undefined }, { priority: window.priority, windowId: window.id, projectId: window.projectId });
        const items = page.items ?? [];
        // Uploads come newest first: stop at the first one older than the window.
        ids = items.filter(({ contentDetails: c }) => c?.videoId && new Date(c.videoPublishedAt ?? 0) >= window.startAt && new Date(c.videoPublishedAt!) < window.endAt).map(({ contentDetails }) => contentDetails!.videoId!);
        reachedStart = items.some(({ contentDetails: c }) => c?.videoPublishedAt && new Date(c.videoPublishedAt) < window.startAt);
        next = page.nextPageToken;
      } else {
        const page = await youtubeApi<SearchPage>('search', {
          part: 'snippet', type: 'video', q: window.query ?? '', maxResults: 50, order: window.orderBy, publishedAfter: rfc3339(window.startAt), publishedBefore: rfc3339(window.endAt),
          pageToken: pageToken ?? undefined, regionCode: window.region || undefined, relevanceLanguage: await language(window.projectId),
        }, { priority: window.priority, windowId: window.id, projectId: window.projectId });
        ids = (page.items ?? []).flatMap((item) => item.id?.videoId ? [item.id.videoId] : []);
        next = page.nextPageToken;
      }
      const saved = await savePage(window, job?.kind ?? 'daily', ids, rules, settings);
      pages += 1; results += ids.length; newVideos += saved.newVideos; newToBrand += saved.newToBrand;
      pageToken = next ?? null;
      const finished = !next || reachedStart || (ids.length === 0 && !window.channelId);
      if (finished) {
        await set(window.id, { status: 'done', pages, results, newVideos, newToBrand, pageToken: null, finishedAt: now() });
        return 'done';
      }
      const parts = !window.channelId && window.priority !== EXTRA && pages >= settings.splitAfterPages ? splitWindow(window.startAt, window.endAt, settings.minWindowHours) : null;
      if (parts) {
        // Too many results for one window: shorter ones find what this one cut off. Videos already read are kept.
        await (await getDb()).insert(youtubeCollectionWindows).values(parts.map((part) => ({
          jobId: window.jobId, projectId: window.projectId, groupIds: window.groupIds, query: window.query, region: window.region, priority: window.priority,
          day: istDay(new Date(part.end.getTime() - 1000)), startAt: part.start, endAt: part.end, orderBy: window.orderBy, parentId: window.id,
        })));
        await set(window.id, { status: 'split', pages, results, newVideos, newToBrand, pageToken: null, finishedAt: now(), error: `More results than ${settings.splitAfterPages} pages: split into ${parts.length} shorter windows.` });
        return 'split';
      }
      if (pages >= settings.maxPages && !window.channelId) {
        if (window.priority !== EXTRA) await searchAgain(window);
        await set(window.id, { status: 'partial', pages, results, newVideos, newToBrand, pageToken, finishedAt: now(), error: `Stopped after ${pages} pages at the shortest window: YouTube has more results.` });
        return 'partial';
      }
      await set(window.id, { pages, results, newVideos, newToBrand, pageToken });
    }
  } catch (error) {
    const progress = { pages, results, newVideos, newToBrand, pageToken };
    if (error instanceof QuotaError) {
      await set(window.id, { ...progress, status: 'quota', nextTryAt: error.until, error: error.message, attempts: window.attempts });
      return 'quota';
    }
    const attempts = window.attempts + 1;
    const permanent = error instanceof YoutubeError && ['playlistNotFound', 'channelNotFound', 'invalidPageToken', 'noKey', 'keyInvalid', 'API_KEY_INVALID'].includes(error.reason);
    const again = !permanent && attempts < MAX_ATTEMPTS;
    await set(window.id, { ...progress, status: 'failed', error: (error instanceof Error ? error.message : String(error)).slice(0, 500),
      // A page token can expire: start the window over rather than fail for good.
      ...(error instanceof YoutubeError && error.reason === 'invalidPageToken' ? { pageToken: null, pages: 0 } : {}),
      nextTryAt: again || (error instanceof YoutubeError && error.reason === 'invalidPageToken') ? new Date(now().getTime() + 5 * 60_000 * 2 ** attempts) : null });
    return 'failed';
  }
}

/** The language a brand asks YouTube to prefer, if any. The country is kept with each search. */
async function language(projectId: number) {
  const [row] = await (await getDb()).select({ language: youtubeBrandSettings.relevanceLanguage }).from(youtubeBrandSettings).where(eq(youtubeBrandSettings.projectId, projectId));
  return row?.language ?? undefined;
}

/** A channel's uploads playlist, read from YouTube the first time. */
export async function uploadsPlaylist(channelId: string, priority: number, projectId?: number) {
  const db = await getDb();
  const [known] = await db.select().from(youtubeChannels).where(eq(youtubeChannels.channelId, channelId));
  if (known?.uploadsPlaylist) return known.uploadsPlaylist;
  const channel = await readChannel({ id: channelId }, priority, projectId);
  if (!channel?.uploadsPlaylist) throw new YoutubeError('YouTube has no such channel, or it has no public uploads.', 404, 'channelNotFound');
  return channel.uploadsPlaylist;
}

/** Look a channel up by id or @handle and save it. */
export async function readChannel(by: { id: string } | { handle: string }, priority: number, projectId?: number) {
  const page = await youtubeApi<{ items?: ChannelItem[] }>('channels', { part: 'snippet,contentDetails,brandingSettings', ...('id' in by ? { id: by.id } : { forHandle: by.handle }) }, { priority, projectId });
  const item = page.items?.[0];
  if (!item) return null;
  const row = channelRow(item);
  await (await getDb()).insert(youtubeChannels).values(row).onConflictDoUpdate({ target: youtubeChannels.channelId, set: { ...row, channelId: undefined } });
  return row;
}

/** The kinds of work, by their priority number, in the order an admin put them. */
export const WORK = { daily: 1, retry: 2, reconcile: 3, backfill: 4, extra: 5 } as const;

/** The next window to run. `searchPriority` is the highest number a search may have with the calls left today. */
export async function nextWindow(searchPriority: number, canRead: boolean, order: (keyof typeof WORK)[], now = new Date()) {
  const db = await getDb();
  const w = youtubeCollectionWindows;
  const kind = sql`case when ${w.status} = 'failed' and ${w.priority} > 2 then 2 else ${w.priority} end`;
  const place = sql`case ${kind} ${sql.join(order.map((name, i) => sql`when ${sql.raw(String(WORK[name]))} then ${sql.raw(String(i))}`), sql` `)} else 9 end`;
  const [row] = await db.select({ window: w }).from(w).innerJoin(youtubeBrandSettings, eq(youtubeBrandSettings.projectId, w.projectId))
    .where(and(
      or(eq(w.status, 'pending'), and(inArray(w.status, ['failed', 'quota']), sql`${w.nextTryAt} <= ${now.toISOString()}::timestamptz`)),
      eq(youtubeBrandSettings.active, true),
      sql`not (${w.priority} >= 4 and ${youtubeBrandSettings.backfillPaused})`,
      or(and(isNull(w.channelId), sql`${w.priority} <= ${searchPriority}`), and(sql`${w.channelId} is not null`, sql`${canRead}`)),
    ))
    .orderBy(place, sql`${youtubeBrandSettings.priority} desc`, sql`${w.startAt} desc`, w.id).limit(1);
  return row?.window ?? null;
}
