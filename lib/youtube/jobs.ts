import { and, asc, eq, gte, inArray, isNull, lt, notExists, or, sql } from 'drizzle-orm';
import { getDb, getMeta, setMeta } from '@/lib/db';
import {
  mentions, youtubeBrandChannels, youtubeBrandSettings, youtubeBrandVideos, youtubeCollectionJobs, youtubeCollectionWindows, youtubeComments, youtubeDiscoveryLogs,
  youtubeErrorLogs, youtubeKeywordGroups, youtubeQuotaLedger, youtubeVideos, youtubeVideoStatistics,
} from '@/lib/db/schema';
import { youtubeApi, YoutubeError, type CommentItem, type CommentPage, type ThreadPage } from './api';
import { attribute, brandRules, EARLIER, nextWindow, processWindow, readVideos, saveVideos, syncMentions, videoRow, WORK } from './collect';
import { askAi, classify, clearOldChannels, enrichChannels } from './enrich';
import { QuotaError, quotaBlockedUntil, quotaUsed, searchesAllowed } from './quota';
import { youtubeSettings, type YoutubeSettings } from './settings';
import { addDays, completedDays, DAY_MS, dayStart, istDay, lastScheduled, searchCore, searchQueries } from './windows';

/** The region of a search that names no country. */
const WORLDWIDE = '';

type Db = Awaited<ReturnType<typeof getDb>>;
/** YouTube allows its data to be stored for 30 days without a refresh. Refreshed at 25, deleted at 30. */
const REFRESH_AFTER_DAYS = 25, DELETE_AFTER_DAYS = 30;
const ago = (now: Date, days: number) => new Date(now.getTime() - days * DAY_MS);

async function brandQueries(db: Db, projectId: number, settings: YoutubeSettings) {
  const [[brand], groups] = await Promise.all([
    db.select().from(youtubeBrandSettings).where(eq(youtubeBrandSettings.projectId, projectId)),
    db.select().from(youtubeKeywordGroups).where(and(eq(youtubeKeywordGroups.projectId, projectId), eq(youtubeKeywordGroups.active, true))),
  ]);
  const queries = searchQueries(groups, brand?.excludeTerms ?? [], settings.termsPerSearch);
  // Each target country is a search of its own. Without one, the search is worldwide.
  const targets = brand?.targetCountries.length ? brand.targetCountries : [WORLDWIDE];
  const across = (regions: string[]) => regions.flatMap((region) => queries.map(({ query, groupIds }) => ({ query, groupIds, region })));
  const extra = brand?.worldwide === 'off' || targets.includes(WORLDWIDE) ? [] : across([WORLDWIDE]);
  return { targeted: across(targets), worldwide: extra, backfill: brand?.worldwide === 'backfill' ? [...across(targets), ...extra] : across(targets) };
}

type NewWindow = { groupIds?: number[]; query?: string; region?: string; channelId?: string; startAt: Date; endAt: Date; orderBy?: string };
async function addJob(db: Db, projectId: number, kind: string, label: string, priority: number, windows: NewWindow[]) {
  if (!windows.length) return null;
  return db.transaction(async (tx) => {
    const [job] = await tx.insert(youtubeCollectionJobs).values({ projectId, kind, label }).returning();
    const rows = windows.map((window) => ({ ...window, jobId: job.id, projectId, priority, day: istDay(new Date(window.endAt.getTime() - 1000)) }));
    for (let i = 0; i < rows.length; i += 500) await tx.insert(youtubeCollectionWindows).values(rows.slice(i, i + 500));
    return { id: job.id, windows: rows.length };
  });
}

/**
 * Search each of the last `days` complete IST days, newest first. A day already searched with the same words is not
 * searched again, so a longer range only adds the days it lacks and starting twice changes nothing.
 */
export async function startBackfill(projectId: number, days: number, now = new Date()) {
  const db = await getDb();
  const settings = await youtubeSettings();
  const queries = (await brandQueries(db, projectId, settings)).backfill;
  const list = completedDays(Math.min(365, Math.max(1, Math.round(days))), now);
  const w = youtubeCollectionWindows;
  const known = await db.select({ query: w.query, region: w.region, startAt: w.startAt }).from(w).innerJoin(youtubeCollectionJobs, eq(youtubeCollectionJobs.id, w.jobId))
    .where(and(eq(w.projectId, projectId), eq(youtubeCollectionJobs.kind, 'backfill'), isNull(w.parentId)));
  const done = new Set(known.map(({ query, region, startAt }) => `${searchCore(query)}@${region ?? ''}@${startAt.getTime()}`));
  const windows = list.flatMap((day) => queries.map((search) => ({ ...search, startAt: dayStart(day), endAt: dayStart(addDays(day, 1)) })))
    .filter(({ query, region, startAt }) => !done.has(`${searchCore(query)}@${region}@${startAt.getTime()}`));
  const job = await addJob(db, projectId, 'backfill', `Last ${list.length} days`, WORK.backfill, windows);
  await db.update(youtubeBrandSettings).set({ backfillDays: list.length, backfillPaused: false, backfillStartedAt: sql`coalesce(${youtubeBrandSettings.backfillStartedAt}, now())`, updatedAt: now })
    .where(eq(youtubeBrandSettings.projectId, projectId));
  return { windows: job?.windows ?? 0, alreadyThere: list.length * queries.length - windows.length };
}

/** What a backfill would cost before it is started: the days it lacks, at the pages past days needed. Rough, because crowded days are split. */
export async function estimateBackfill(projectId: number, days: number, now = new Date()) {
  const db = await getDb();
  const w = youtubeCollectionWindows;
  const queries = (await brandQueries(db, projectId, await youtubeSettings())).backfill;
  const rows = await db.select({ query: w.query, region: w.region, startAt: w.startAt, status: w.status, pages: w.pages, parentId: w.parentId }).from(w).innerJoin(youtubeCollectionJobs, eq(youtubeCollectionJobs.id, w.jobId))
    .where(and(eq(w.projectId, projectId), eq(youtubeCollectionJobs.kind, 'backfill')));
  const there = new Map(rows.filter(({ parentId }) => !parentId).map((row) => [`${searchCore(row.query)}@${row.region ?? ''}@${row.startAt.getTime()}`, row.status]));
  const wanted = completedDays(days, now).flatMap((day) => queries.map(({ query, region }) => there.get(`${searchCore(query)}@${region}@${dayStart(day).getTime()}`)));
  const left = wanted.filter((status) => !status || ['pending', 'quota', 'failed'].includes(status)).length;
  const read = rows.filter(({ status }) => ['done', 'split', 'partial'].includes(status));
  const perSearch = read.length ? rows.reduce((all, { pages }) => all + pages, 0) / read.filter(({ parentId }) => !parentId).length || 1 : 1;
  const calls = Math.ceil(left * Math.max(1, perSearch));
  return { searches: left, calls, units: calls + Math.ceil(calls / 2) };
}

/** After a brand's words change: backfill days still waiting are searched with the new words. Days already read stay as they are. */
export async function updateWaiting(projectId: number) {
  const db = await getDb();
  const w = youtubeCollectionWindows;
  const queries = (await brandQueries(db, projectId, await youtubeSettings())).backfill;
  const waiting = await db.select({ id: w.id, jobId: w.jobId, query: w.query, region: w.region, day: w.day, startAt: w.startAt, endAt: w.endAt }).from(w).innerJoin(youtubeCollectionJobs, eq(youtubeCollectionJobs.id, w.jobId))
    .where(and(eq(w.projectId, projectId), eq(youtubeCollectionJobs.kind, 'backfill'), eq(w.status, 'pending'), eq(w.pages, 0), isNull(w.parentId)));
  const same = (a: { query: string | null; region: string | null }) => (now: { query: string; region: string }) => now.query === a.query && now.region === (a.region ?? '');
  const stale = waiting.filter((row) => !queries.some(same(row)));
  if (!stale.length) return 0;
  const days = [...new Map(stale.map((row) => [row.startAt.getTime(), row])).values()];
  const kept = new Set(waiting.filter((row) => !stale.includes(row)).map(({ query, region, startAt }) => `${query}@${region ?? ''}@${startAt.getTime()}`));
  const rows = days.flatMap(({ jobId, day, startAt, endAt }) => queries.map((search) => ({ jobId, projectId, priority: WORK.backfill, day, startAt, endAt, ...search })))
    .filter(({ query, region, startAt }) => !kept.has(`${query}@${region}@${startAt.getTime()}`));
  await db.transaction(async (tx) => {
    await tx.delete(w).where(inArray(w.id, stale.map(({ id }) => id)));
    for (let i = 0; i < rows.length; i += 500) await tx.insert(w).values(rows.slice(i, i + 500));
  });
  return days.length;
}

/** Search chosen days again, for example after changing keywords or to look for late videos. */
export async function recheckDays(projectId: number, days: string[], label: string) {
  const db = await getDb();
  const queries = (await brandQueries(db, projectId, await youtubeSettings())).targeted;
  return addJob(db, projectId, 'reconcile', label, days.length <= 3 ? WORK.reconcile : WORK.backfill,
    days.flatMap((day) => queries.map((search) => ({ ...search, startAt: dayStart(day), endAt: dayStart(addDays(day, 1)), orderBy: 'date' }))));
}

const slotKey = (projectId: number) => `youtube_slot_${projectId}`;
const recheckKey = (projectId: number) => `youtube_recheck_${projectId}`;

/**
 * A collection for a brand: the last 24 hours of every search, or longer when the app was off, and the new uploads
 * of its watched channels. Reading a full day each time also finds videos YouTube lists late.
 */
export async function collectNow(projectId: number, kind: 'daily' | 'manual', now = new Date()) {
  const db = await getDb();
  const settings = await youtubeSettings();
  const w = youtubeCollectionWindows;
  const [last] = await db.select({ end: sql<string | null>`max(${w.endAt})` }).from(w).innerJoin(youtubeCollectionJobs, eq(youtubeCollectionJobs.id, w.jobId))
    .where(and(eq(w.projectId, projectId), inArray(youtubeCollectionJobs.kind, ['daily', 'manual']), isNull(w.channelId), eq(w.status, 'done')));
  const since = new Date(Math.max(ago(now, 7).getTime(), Math.min(ago(now, 1).getTime(), last?.end ? new Date(last.end).getTime() : Infinity)));
  const queries = (await brandQueries(db, projectId, settings)).targeted;
  const channels = await db.select().from(youtubeBrandChannels).where(and(eq(youtubeBrandChannels.projectId, projectId), eq(youtubeBrandChannels.status, 'active')));
  const windows: NewWindow[] = [
    ...queries.map((search) => ({ ...search, startAt: since, endAt: now, orderBy: 'date' })),
    // The first read of a channel goes back as far as the backfill; it costs units, not searches.
    ...channels.toSorted((a, b) => b.priority - a.priority).map(({ channelId, lastCheckedAt }) => ({ channelId, startAt: lastCheckedAt ? ago(lastCheckedAt, 2) : ago(now, 90), endAt: now })),
  ];
  // A search still waiting from the slot before is covered by this one.
  await db.update(w).set({ status: 'skipped', finishedAt: now, error: 'Covered by a later collection.' })
    .where(and(eq(w.projectId, projectId), eq(w.priority, WORK.daily), inArray(w.status, ['pending', 'quota']), eq(w.pages, 0)));
  return addJob(db, projectId, kind, kind === 'daily' ? 'Scheduled collection' : 'Asked for by hand', WORK.daily, windows);
}

/**
 * Once a day: the two days before yesterday, which with the scheduled collections covers the last 72 hours; one more
 * day of the last week, so that each is read again within four days; a worldwide search of the last 72 hours; and one
 * day of the last month when searches are left. Each recheck looks for videos YouTube listed late.
 */
async function dailyRechecks(projectId: number, now: Date) {
  const today = istDay(now);
  const turn = Math.floor(now.getTime() / DAY_MS);
  await recheckDays(projectId, [addDays(today, -2), addDays(today, -3), addDays(today, -(4 + turn % 4))], 'Daily recheck of the last week');
  const db = await getDb();
  const { targeted: queries, worldwide } = await brandQueries(db, projectId, await youtubeSettings());
  await addJob(db, projectId, 'worldwide', 'Worldwide search of the last 72 hours', WORK.reconcile, worldwide.map((search) => ({ ...search, startAt: ago(now, 3), endAt: now, orderBy: 'date' })));
  const day = addDays(today, -(8 + turn % 23));
  await addJob(db, projectId, 'reconcile', 'Rolling recheck of the last month', WORK.extra,
    queries.map((search) => ({ ...search, startAt: dayStart(day), endAt: dayStart(addDays(day, 1)), orderBy: 'date' })));
}

/** Add the collections that are due. The slot is remembered, so each scheduled time runs once, also after a restart. */
export async function queueDue(settings: YoutubeSettings, now = new Date()) {
  const slot = lastScheduled(settings.schedule, now);
  if (!slot) return 0;
  const db = await getDb();
  const brands = await db.select().from(youtubeBrandSettings).where(eq(youtubeBrandSettings.active, true));
  let added = 0;
  for (const { projectId } of brands) {
    if ((await getMeta<string>(slotKey(projectId))) !== slot.toISOString()) {
      if (await collectNow(projectId, 'daily', now)) added++;
      await setMeta(slotKey(projectId), slot.toISOString());
    }
    if ((await getMeta<string>(recheckKey(projectId))) !== istDay(now)) {
      await dailyRechecks(projectId, now);
      await setMeta(recheckKey(projectId), istDay(now));
    }
  }
  return added;
}

/** Take a video out everywhere: YouTube says it was deleted or made private, or it could not be refreshed in 30 days. */
async function forget(videoIds: string[]) {
  if (!videoIds.length) return;
  const db = await getDb();
  const linked = await db.select().from(youtubeBrandVideos).where(inArray(youtubeBrandVideos.videoId, videoIds));
  const projectIds = [...new Set(linked.map(({ projectId }) => projectId))];
  await db.transaction(async (tx) => {
    if (projectIds.length) await tx.delete(mentions).where(and(inArray(mentions.projectId, projectIds), eq(mentions.source, 'youtube'), isNull(mentions.importFileId), inArray(mentions.externalId, videoIds)));
    await tx.delete(youtubeVideos).where(inArray(youtubeVideos.videoId, videoIds));
  });
}

/** Bring details and figures up to date: daily for a video's first month, then before the 30 days YouTube allows run out. */
export async function refreshVideos(settings: YoutubeSettings, limit = 500, now = new Date()) {
  const db = await getDb();
  const due = await db.select({ id: youtubeVideos.videoId }).from(youtubeVideos)
    .where(or(isNull(youtubeVideos.statusReadAt), lt(youtubeVideos.refreshedAt, ago(now, REFRESH_AFTER_DAYS)), and(gte(youtubeVideos.publishedAt, ago(now, 30)), lt(youtubeVideos.refreshedAt, ago(now, 1)))))
    .orderBy(asc(youtubeVideos.refreshedAt)).limit(limit);
  let removed = 0;
  for (let i = 0; i < due.length; i += 50) {
    const ids = due.slice(i, i + 50).map(({ id }) => id);
    const items = await readVideos(ids, WORK.reconcile);
    let gone = ids.filter((id) => !items.some((item) => item.id === id));
    if (gone.length) {
      // Asked a second time before anything is deleted.
      const again = await readVideos(gone, WORK.reconcile);
      items.push(...again);
      gone = gone.filter((id) => !again.some((item) => item.id === id));
    }
    await saveVideos(items.map((item) => videoRow(item, now)).filter((row) => row !== null));
    await forget(gone);
    removed += gone.length;
    const linked = await db.select().from(youtubeBrandVideos).where(inArray(youtubeBrandVideos.videoId, items.map(({ id }) => id).concat('')));
    for (const projectId of new Set(linked.map((row) => row.projectId))) await syncMentions(projectId, linked.filter((row) => row.projectId === projectId).map(({ videoId }) => videoId), settings);
  }
  return { refreshed: due.length - removed, removed };
}

/** YouTube videos the app had before the engine join it, with their real figures and a reason. None is removed here. */
export async function adoptEarlier(settings: YoutubeSettings, limit = 200) {
  const db = await getDb();
  const rows = await db.select({ projectId: mentions.projectId, videoId: mentions.externalId }).from(mentions)
    .innerJoin(youtubeBrandSettings, and(eq(youtubeBrandSettings.projectId, mentions.projectId), eq(youtubeBrandSettings.active, true)))
    .where(and(eq(mentions.source, 'youtube'), isNull(mentions.importFileId), sql`${mentions.externalId} ~ '^[A-Za-z0-9_-]{11}$'`,
      notExists(db.select({ one: sql`1` }).from(youtubeBrandVideos).where(and(eq(youtubeBrandVideos.projectId, mentions.projectId), eq(youtubeBrandVideos.videoId, mentions.externalId))))))
    .orderBy(asc(mentions.projectId)).limit(limit);
  let adopted = 0;
  for (const projectId of new Set(rows.map((row) => row.projectId))) {
    const ids = rows.filter((row) => row.projectId === projectId).map(({ videoId }) => videoId!);
    const items = await readVideos(ids, WORK.reconcile);
    await saveVideos(items.map((item) => videoRow(item)).filter((row) => row !== null));
    const videos = items.length ? await db.select().from(youtubeVideos).where(inArray(youtubeVideos.videoId, items.map(({ id }) => id))) : [];
    await attribute(projectId, videos, EARLIER, null, await brandRules(projectId), settings);
    const gone = ids.filter((id) => !items.some((item) => item.id === id));
    if (gone.length) {
      const again = await readVideos(gone, WORK.reconcile);
      const lost = gone.filter((id) => !again.some((item) => item.id === id));
      if (lost.length) await db.delete(mentions).where(and(eq(mentions.projectId, projectId), eq(mentions.source, 'youtube'), isNull(mentions.importFileId), inArray(mentions.externalId, lost)));
    }
    adopted += videos.length;
  }
  return adopted;
}

const MAX_COMMENT_PAGES = 5;

/** One video's comments and replies. A full read also removes comments deleted on YouTube. */
export async function readComments(videoId: string, now = new Date()) {
  const db = await getDb();
  const save = async (items: { item: CommentItem; parentId: string | null; replies: number | null }[]) => {
    const rows = items.flatMap(({ item, parentId, replies }) => {
      const publishedAt = new Date(item.snippet?.publishedAt ?? '');
      const text = (item.snippet?.textOriginal ?? item.snippet?.textDisplay ?? '').toWellFormed().replaceAll('\u0000', '').slice(0, 5000);
      if (!text || Number.isNaN(publishedAt.getTime())) return [];
      const updatedAt = new Date(item.snippet?.updatedAt ?? '');
      return [{ commentId: item.id, videoId, parentId, author: item.snippet?.authorDisplayName ?? null, authorChannelId: item.snippet?.authorChannelId?.value ?? null, text,
        likes: item.snippet?.likeCount ?? null, replies, publishedAt, updatedAt: Number.isNaN(updatedAt.getTime()) ? null : updatedAt, fetchedAt: now }];
    });
    const unique = [...new Map(rows.map((row) => [row.commentId, row])).values()];
    if (unique.length) await db.insert(youtubeComments).values(unique).onConflictDoUpdate({
      target: youtubeComments.commentId,
      set: { text: sql`excluded.text`, likes: sql`excluded.likes`, replies: sql`excluded.replies`, author: sql`excluded.author`, updatedAt: sql`excluded.updated_at`, fetchedAt: sql`excluded.fetched_at` },
    });
    return unique.length;
  };
  let saved = 0, pageToken: string | undefined, complete = true;
  try {
    for (let pages = 0; ; ) {
      const page = await youtubeApi<ThreadPage>('commentThreads', { part: 'snippet,replies', videoId, maxResults: 100, order: 'time', textFormat: 'plainText', pageToken }, { priority: WORK.extra });
      for (const thread of page.items ?? []) {
        const top = thread.snippet?.topLevelComment;
        if (!top) continue;
        const total = thread.snippet?.totalReplyCount ?? 0;
        let replies = thread.replies?.comments ?? [];
        // A thread carries only its first few replies; the rest are asked for separately.
        if (total > replies.length) {
          replies = [];
          let token: string | undefined;
          for (let n = 0; n < MAX_COMMENT_PAGES; n++) {
            const more = await youtubeApi<CommentPage>('comments', { part: 'snippet', parentId: top.id, maxResults: 100, textFormat: 'plainText', pageToken: token }, { priority: WORK.extra });
            replies.push(...more.items ?? []);
            token = more.nextPageToken;
            if (!token) break;
          }
          if (token) complete = false;
        }
        saved += await save([{ item: top, parentId: null, replies: total }, ...replies.map((item) => ({ item, parentId: top.id, replies: null }))]);
      }
      pageToken = page.nextPageToken;
      if (!pageToken) break;
      if (++pages >= MAX_COMMENT_PAGES) { complete = false; break; }
    }
  } catch (error) {
    if (!(error instanceof YoutubeError) || !['commentsDisabled', 'videoNotFound'].includes(error.reason)) throw error;
    if (error.reason === 'commentsDisabled') {
      await db.delete(youtubeComments).where(eq(youtubeComments.videoId, videoId));
      await db.update(youtubeVideos).set({ commentsOff: true, commentsReadAt: now }).where(eq(youtubeVideos.videoId, videoId));
    } else await db.update(youtubeVideos).set({ commentsReadAt: now }).where(eq(youtubeVideos.videoId, videoId));
    return 0;
  }
  if (complete) await db.delete(youtubeComments).where(and(eq(youtubeComments.videoId, videoId), lt(youtubeComments.fetchedAt, now)));
  await db.update(youtubeVideos).set({ commentsOff: false, commentsReadAt: now }).where(eq(youtubeVideos.videoId, videoId));
  return saved;
}

/** Comments of relevant recent videos: daily in a video's first week, weekly after that. */
async function commentsDue(settings: YoutubeSettings, limit: number, now: Date) {
  const db = await getDb();
  const v = youtubeVideos;
  return db.selectDistinct({ videoId: v.videoId, publishedAt: v.publishedAt }).from(v)
    .innerJoin(youtubeBrandVideos, and(eq(youtubeBrandVideos.videoId, v.videoId), eq(youtubeBrandVideos.relevant, true)))
    .innerJoin(youtubeBrandSettings, and(eq(youtubeBrandSettings.projectId, youtubeBrandVideos.projectId), eq(youtubeBrandSettings.active, true), eq(youtubeBrandSettings.comments, true)))
    .where(and(gte(v.publishedAt, ago(now, settings.commentDays)), sql`coalesce(${v.comments}, 0) > 0`,
      or(isNull(v.commentsReadAt), lt(v.commentsReadAt, ago(now, 7)), and(eq(v.commentsOff, false), gte(v.publishedAt, ago(now, 7)), lt(v.commentsReadAt, ago(now, 1))))))
    .orderBy(sql`${v.publishedAt} desc`).limit(limit);
}

/** What YouTube's rules and good housekeeping remove. */
export async function applyRetention(now = new Date()) {
  const db = await getDb();
  await db.delete(youtubeComments).where(lt(youtubeComments.fetchedAt, ago(now, DELETE_AFTER_DAYS)));
  await db.delete(youtubeVideoStatistics).where(lt(youtubeVideoStatistics.day, istDay(ago(now, DELETE_AFTER_DAYS))));
  const stale = await db.select({ id: youtubeVideos.videoId }).from(youtubeVideos).where(lt(youtubeVideos.refreshedAt, ago(now, DELETE_AFTER_DAYS))).limit(1000);
  await forget(stale.map(({ id }) => id));
  await clearOldChannels(DELETE_AFTER_DAYS);
  await db.delete(youtubeQuotaLedger).where(lt(youtubeQuotaLedger.day, istDay(ago(now, 90))));
  await db.delete(youtubeErrorLogs).where(lt(youtubeErrorLogs.at, ago(now, 90)));
  await db.delete(youtubeDiscoveryLogs).where(lt(youtubeDiscoveryLogs.at, ago(now, 180)));
  return stale.length;
}

/** Close jobs whose windows are all finished, and note when channels were read. */
async function closeJobs(now: Date) {
  const db = await getDb();
  const w = youtubeCollectionWindows;
  await db.update(youtubeCollectionJobs).set({ status: 'done', finishedAt: now }).where(and(eq(youtubeCollectionJobs.status, 'open'),
    notExists(db.select({ one: sql`1` }).from(w).where(and(eq(w.jobId, youtubeCollectionJobs.id), or(inArray(w.status, ['pending', 'running', 'quota']), and(eq(w.status, 'failed'), sql`${w.nextTryAt} is not null`)))))));
}

const LAST_KEY = 'youtube_last_success', SWEEP_KEY = 'youtube_sweep';
export const lastSuccess = () => getMeta<string>(LAST_KEY);

/** Windows a stopped worker left running continue from their saved page. */
export async function resumeInterrupted() {
  await (await getDb()).update(youtubeCollectionWindows).set({ status: 'pending' }).where(eq(youtubeCollectionWindows.status, 'running'));
}

/**
 * One turn of the engine, called every few minutes: add what is due, then work through windows, most urgent first,
 * until time or quota runs out. Looking again after every window keeps a long backfill from delaying the schedule.
 */
export async function youtubeTick(options: { budgetMs?: number; maxWindows?: number } = {}) {
  const settings = await youtubeSettings();
  if (!settings.enabled) return { windows: 0, reason: 'off' };
  const until = Date.now() + (options.budgetMs ?? 4 * 60_000);
  await resumeInterrupted();
  await queueDue(settings);
  let windows = 0, reason = 'nothing waiting';
  while (Date.now() < until && windows < (options.maxWindows ?? Infinity)) {
    if (await quotaBlockedUntil()) { reason = 'quota'; break; }
    const used = await quotaUsed();
    const canRead = used.general < settings.unitsPerDay;
    const highest = !canRead ? 0 : searchesAllowed(WORK.backfill, used, settings) > 0 ? WORK.extra : searchesAllowed(WORK.daily, used, settings) > 0 ? WORK.reconcile : 0;
    const window = await nextWindow(highest, canRead, settings.order);
    if (!window) { if (highest < WORK.extra) reason = 'quota'; break; }
    const status = await processWindow(window);
    windows++;
    if (status === 'done' && window.channelId) await (await getDb()).update(youtubeBrandChannels).set({ lastCheckedAt: window.endAt })
      .where(and(eq(youtubeBrandChannels.projectId, window.projectId), eq(youtubeBrandChannels.channelId, window.channelId)));
    if (status === 'done' || status === 'split' || status === 'partial') await setMeta(LAST_KEY, new Date().toISOString());
    reason = 'time';
  }
  await closeJobs(new Date());
  try {
    await adoptEarlier(settings);
    await refreshVideos(settings);
    await enrichChannels();
    for (const { videoId } of await commentsDue(settings, 40, new Date())) {
      if (Date.now() > until + 60_000) break;
      await readComments(videoId);
    }
  } catch (error) {
    if (!(error instanceof QuotaError) && !(error instanceof YoutubeError)) throw error;
    console.error('[youtube]', error.message);
  }
  // Apart from the calls to YouTube, so a used-up quota does not hold up what is already stored.
  await classify();
  await askAi().catch((error) => console.error('[youtube] AI geography:', error instanceof Error ? error.message : error));
  if ((await getMeta<string>(SWEEP_KEY)) !== istDay(new Date())) {
    await applyRetention();
    await setMeta(SWEEP_KEY, istDay(new Date()));
  }
  return { windows, reason };
}

/**
 * True when this brand's YouTube videos must stay out of AI analysis and media value: YouTube allows no new metrics
 * made from its data without approval, and an admin has not recorded one.
 */
export async function youtubeAnalysisOff(projectId: number) {
  return !(await youtubeSettings()).derivedAnalysisApproved && await engineCovers(projectId);
}

/** Is this brand's YouTube collection done here, rather than by the general source search? */
export async function engineCovers(projectId: number) {
  if (!(await youtubeSettings()).enabled) return false;
  const [brand] = await (await getDb()).select({ active: youtubeBrandSettings.active }).from(youtubeBrandSettings).where(eq(youtubeBrandSettings.projectId, projectId));
  return brand?.active === true;
}
