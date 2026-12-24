import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { and, eq, sql } from 'drizzle-orm';
import { nextQuotaReset, quotaDay, searchesAllowed } from '../lib/youtube/quota';
import { hasTerm, judge, type BrandRules } from '../lib/youtube/relevance';
import { cleanSettings, DEFAULT_SETTINGS } from '../lib/youtube/settings';
import { addDays, completedDays, dayStart, istDay, lastScheduled, nextScheduled, rfc3339, searchQueries, splitWindow } from '../lib/youtube/windows';

const dir = mkdtempSync(join(tmpdir(), 'agilitas-youtube-'));
before(() => { process.env.PGLITE_DIR = dir; delete process.env.DATABASE_URL; delete process.env.DEMO_MODE; process.env.YOUTUBE_API_KEY = 'test-key'; });
after(() => rmSync(dir, { recursive: true, force: true }));

// ---- rules ----

test('windows are IST days with exact boundaries, newest first', () => {
  const days = completedDays(90, new Date('2026-12-20T20:00:00Z')); // already 21 December in India
  assert.equal(days.length, 90);
  assert.equal(days[0], '2026-12-20');
  assert.equal(days[89], '2026-09-22');
  assert.equal(rfc3339(dayStart('2026-12-20')), '2026-12-19T18:30:00Z');
  for (const day of days) assert.equal(dayStart(addDays(day, 1)).getTime() - dayStart(day).getTime(), 86_400_000);
});

test('a full window splits 24 → 12 → 6 → 3 → 1 hours without gaps, and no further', () => {
  let [start, end] = [dayStart('2026-12-20'), dayStart('2026-12-21')];
  const sizes: number[] = [];
  for (;;) {
    const parts = splitWindow(start, end);
    if (!parts) break;
    assert.equal(parts[0].end.getTime(), end.getTime());
    assert.equal(parts.at(-1)!.start.getTime(), start.getTime());
    parts.slice(1).forEach((part, i) => assert.equal(part.end.getTime(), parts[i].start.getTime()));
    ({ start, end } = parts[0]);
    sizes.push((end.getTime() - start.getTime()) / 3_600_000);
  }
  assert.deepEqual(sizes, [12, 6, 3, 1]);
  assert.equal(splitWindow(dayStart('2026-12-20'), new Date(dayStart('2026-12-20').getTime() + 6 * 3_600_000), 6), null);
});

test('searches join groups with OR, keep competitors apart and carry exclusions', () => {
  const group = (id: number, kind: string, terms: string[], priority = 50) => ({ id, kind, terms, excludeTerms: [], priority });
  const queries = searchQueries([group(1, 'brand', ['Lotto', 'Lotto Sport']), group(2, 'product', ['Lotto shoes']), group(3, 'competitor', ['Kappa']), group(4, 'recognise', ['Lotto Italia'])], ['lottery', 'lucky draw']);
  assert.deepEqual(queries.map(({ query, groupIds }) => [query, groupIds]), [
    ['Lotto|"Lotto Sport"|"Lotto shoes" -lottery -"lucky draw"', [1, 2]], ['Kappa -lottery -"lucky draw"', [3]]]);
  const many = searchQueries([group(1, 'brand', Array.from({ length: 30 }, (_, i) => `t${i}`))], [], 12);
  assert.equal(many.length, 3);
  assert.equal(many.flatMap(({ query }) => query.split('|')).length, 30);
});

test('the schedule is read in IST', () => {
  const times = ['06:00', '12:00', '18:00', '23:30'];
  assert.equal(nextScheduled(times, new Date('2026-12-21T07:00:00Z'))!.toISOString(), '2026-12-21T12:30:00.000Z');
  assert.equal(lastScheduled(times, new Date('2026-12-20T23:00:00Z'))!.toISOString(), '2026-12-20T18:00:00.000Z');
});

test('the quota day follows Pacific time, summer and winter', () => {
  assert.equal(quotaDay(new Date('2026-12-21T07:59:00Z')), '2026-12-20');
  assert.equal(nextQuotaReset(new Date('2026-12-21T07:59:00Z')).toISOString(), '2026-12-21T08:00:00.000Z');
  assert.equal(nextQuotaReset(new Date('2026-07-01T12:00:00Z')).toISOString(), '2026-07-02T07:00:00.000Z');
  assert.equal(nextQuotaReset(new Date('2026-11-01T08:00:00Z')).toISOString(), '2026-11-02T08:00:00.000Z'); // the clocks change this night
});

test('a backfill leaves the reserve for scheduled searches', () => {
  const settings = { searchesPerDay: 100, reservedSearches: 40 };
  assert.equal(searchesAllowed(4, { search: 0, scheduled: 0 }, settings), 60);
  assert.equal(searchesAllowed(4, { search: 60, scheduled: 0 }, settings), 0);
  assert.equal(searchesAllowed(1, { search: 60, scheduled: 0 }, settings), 40);
  assert.equal(searchesAllowed(4, { search: 70, scheduled: 30 }, settings), 20);
});

test('settings out of range fall back and the order always holds every kind', () => {
  const settings = cleanSettings({ enabled: true, minWindowHours: 5, schedule: ['25:00', '07:15', '07:15'], maxPages: 999, order: ['backfill', 'nonsense'] });
  assert.equal(settings.minWindowHours, 1);
  assert.deepEqual(settings.schedule, ['07:15']);
  assert.equal(settings.maxPages, 20);
  assert.deepEqual(settings.order, ['backfill', 'daily', 'retry', 'reconcile', 'extra']);
  assert.equal(DEFAULT_SETTINGS.derivedAnalysisApproved, false);
});

const lotto: BrandRules = {
  groups: [{ id: 1, kind: 'brand', terms: ['Lotto', 'Lotto Sport'], excludeTerms: [] }, { id: 2, kind: 'competitor', terms: ['Kappa'], excludeTerms: [] }],
  excludeTerms: ['lottery', 'jackpot'], contextTerms: ['shoes', 'football', 'sport'], channels: new Map([['UCofficial', 'official'], ['UCnews', 'media']]),
};

test('relevance tells the brand from the lottery and gives its reason', () => {
  assert.equal(hasTerm('lottoland tips', 'Lotto'), false);
  assert.equal(hasTerm('new #one8 shoes', 'one8'), true);
  assert.equal(hasTerm('विराट कोहली के जूते', 'कोहली'), true);
  assert.equal(judge({ title: 'Lotto jackpot results tonight' }, lotto).relevant, false);
  const vague = judge({ title: 'Lotto numbers for today' }, lotto);
  assert.deepEqual([vague.relevant, vague.needsReview], [false, true]);
  const review = judge({ title: 'Lotto running shoes review' }, lotto);
  assert.deepEqual([review.relevant, review.category, review.needsReview], [true, 'review', false]);
  assert.equal(judge({ title: 'Lotto vs Kappa football boots' }, lotto).category, 'comparison');
  assert.equal(judge({ title: 'IND vs SL highlights, fan moment and his new Lotto football shoes' }, lotto).category, 'direct');
  assert.equal(judge({ title: 'Kappa football kit' }, lotto).category, 'competitor');
  assert.equal(judge({ title: 'Weekend special', channelId: 'UCofficial' }, lotto).category, 'official');
  assert.equal(judge({ title: 'Lotto opens football store', channelId: 'UCnews' }, lotto).category, 'news');
  assert.equal(judge({ title: 'Cooking pasta' }, lotto).relevant, false);
  assert.equal(judge({ title: 'My day out', description: 'wearing Lotto football shoes' }, lotto).needsReview, true);
});

// ---- the engine, with a stand-in for YouTube ----

type Fake = { id: string; title: string; at: Date; channel?: string };
const fake = { videos: [] as Fake[], calls: [] as URL[], fail: null as null | ((url: URL) => { status: number; body: unknown } | null), gone: new Set<string>(), commentsOff: new Set<string>() };
const item = (v: Fake) => ({ id: v.id, snippet: { title: v.title, description: 'x', channelId: v.channel ?? 'UCx', channelTitle: 'Someone', publishedAt: v.at.toISOString() }, contentDetails: { duration: 'PT1M5S' }, statistics: { viewCount: '100', commentCount: '2' } });
async function transport(address: string) {
  const url = new URL(address);
  fake.calls.push(url);
  const failed = fake.fail?.(url);
  if (failed) return { status: failed.status, json: async () => failed.body };
  const q = url.searchParams, from = Number(q.get('pageToken') ?? 0);
  const page = (list: unknown[]) => ({ items: list.slice(from, from + 50), nextPageToken: list.length > from + 50 ? String(from + 50) : undefined, pageInfo: { totalResults: 1_000_000 } });
  let body: unknown = {};
  if (url.pathname.endsWith('/search')) {
    const [after, before] = [new Date(q.get('publishedAfter')!), new Date(q.get('publishedBefore')!)];
    body = page(fake.videos.filter((v) => v.at >= after && v.at < before && !fake.gone.has(v.id)).map((v) => ({ id: { videoId: v.id } })));
  } else if (url.pathname.endsWith('/videos')) {
    const ids = q.get('id')!.split(',');
    body = { items: fake.videos.filter((v) => ids.includes(v.id) && !fake.gone.has(v.id)).map(item) };
  } else if (url.pathname.endsWith('/channels')) body = { items: [{ id: q.get('id'), snippet: { title: 'Channel' }, contentDetails: { relatedPlaylists: { uploads: `UU${q.get('id')}` } } }] };
  else if (url.pathname.endsWith('/playlistItems')) body = page(fake.videos.filter((v) => `UU${v.channel}` === q.get('playlistId')).toSorted((a, b) => b.at.getTime() - a.at.getTime()).map((v) => ({ contentDetails: { videoId: v.id, videoPublishedAt: v.at.toISOString() } })));
  else if (url.pathname.endsWith('/commentThreads')) {
    const id = q.get('videoId')!;
    if (fake.commentsOff.has(id)) return { status: 403, json: async () => ({ error: { message: 'off', errors: [{ reason: 'commentsDisabled' }] } }) };
    body = { items: [{ snippet: { totalReplyCount: 1, topLevelComment: { id: `${id}-c`, snippet: { textOriginal: 'Nice', publishedAt: '2026-12-01T00:00:00Z' } } } }] };
  } else if (url.pathname.endsWith('/comments')) body = { items: [{ id: `${q.get('parentId')}.r`, snippet: { textOriginal: 'Agreed', publishedAt: '2026-12-02T00:00:00Z' } }] };
  return { status: 200, json: async () => body };
}

async function setup(name: string) {
  const { getDb, setMeta } = await import('../lib/db');
  const schema = await import('../lib/db/schema');
  const api = await import('../lib/youtube/api');
  const jobs = await import('../lib/youtube/jobs');
  const { saveYoutubeSettings } = await import('../lib/youtube/settings');
  const db = await getDb();
  api.setYoutubeTransport(transport);
  api.retryDelays.splice(0, 3, 0, 0, 0);
  Object.assign(fake, { videos: [], calls: [], fail: null, gone: new Set(), commentsOff: new Set() });
  await db.delete(schema.youtubeBrandSettings);
  await db.delete(schema.youtubeCollectionJobs);
  await db.delete(schema.youtubeVideos);
  await db.delete(schema.youtubeQuotaUsage);
  await setMeta('youtube_quota_block', null);
  await saveYoutubeSettings({ ...DEFAULT_SETTINGS, enabled: true, schedule: [], searchesPerDay: 1000, reservedSearches: 0 });
  const [project] = await db.insert(schema.projects).values({ name }).returning();
  await db.insert(schema.youtubeBrandSettings).values({ projectId: project.id, active: true, comments: false });
  await db.insert(schema.youtubeKeywordGroups).values({ projectId: project.id, name: 'Brand', terms: ['one8'] });
  return { db, schema, jobs, saveYoutubeSettings, projectId: project.id };
}
const yesterday = () => dayStart(addDays(istDay(new Date()), -1)).getTime();

test('a backfill adds one window a day and starting it again adds only missing days', async () => {
  const { jobs, projectId } = await setup('Backfill');
  assert.equal((await jobs.startBackfill(projectId, 30)).windows, 30);
  assert.deepEqual(await jobs.startBackfill(projectId, 30), { windows: 0, alreadyThere: 30 });
  assert.equal((await jobs.startBackfill(projectId, 90)).windows, 60);
});

test('changed words reach the days still waiting, and a new exclusion keeps read days read', async () => {
  const { db, schema, jobs, projectId } = await setup('Words');
  const w = schema.youtubeCollectionWindows;
  await jobs.startBackfill(projectId, 3);
  await jobs.youtubeTick({ maxWindows: 1 });
  await db.update(schema.youtubeBrandSettings).set({ excludeTerms: ['acer', 'one8 commune'] }).where(eq(schema.youtubeBrandSettings.projectId, projectId));
  assert.equal(await jobs.updateWaiting(projectId), 2);
  const rows = await db.select().from(w).where(eq(w.projectId, projectId));
  assert.deepEqual(rows.map(({ status, query }) => `${status} ${query}`).toSorted(), ['done one8', 'pending one8 -acer -"one8 commune"', 'pending one8 -acer -"one8 commune"']);
  assert.equal((await jobs.startBackfill(projectId, 3)).windows, 0);
  assert.equal(await jobs.updateWaiting(projectId), 0);
});

test('every page is read, a video is stored once, and it is dated when it was published', async () => {
  const { db, schema, jobs, projectId } = await setup('Paging');
  fake.videos = Array.from({ length: 120 }, (_, i) => ({ id: `page${String(i).padStart(7, '0')}`, title: `one8 shoes ${i}`, at: new Date(yesterday() + i * 60_000) }));
  await jobs.startBackfill(projectId, 1);
  await jobs.youtubeTick();
  const [window] = await db.select().from(schema.youtubeCollectionWindows).where(eq(schema.youtubeCollectionWindows.projectId, projectId));
  assert.deepEqual([window.status, window.pages, window.results, window.newVideos], ['done', 3, 120, 120]);
  const rows = await db.select().from(schema.mentions).where(eq(schema.mentions.projectId, projectId));
  assert.equal(rows.length, 120);
  assert.equal(rows.find(({ externalId }) => externalId === 'page0000005')!.publishedAt.getTime(), yesterday() + 5 * 60_000);
  assert.equal(rows[0].engagement, null); // figures stay out of totals until approved
  await jobs.recheckDays(projectId, [addDays(istDay(new Date()), -1)], 'again');
  await jobs.youtubeTick();
  assert.equal((await db.select().from(schema.youtubeVideos)).length, 120);
  const [link] = await db.select().from(schema.youtubeBrandVideos).where(eq(schema.youtubeBrandVideos.videoId, 'page0000005'));
  assert.deepEqual([link.timesSeen, link.sources.toSorted()], [2, ['backfill', 'reconcile']]);
});

test('a crowded day is split until each part is read, with nothing lost', async () => {
  const { db, schema, jobs, projectId } = await setup('Splitting');
  fake.videos = Array.from({ length: 400 }, (_, i) => ({ id: `full${String(i).padStart(7, '0')}`, title: `one8 ${i}`, at: new Date(yesterday() + i * 3 * 60_000) }));
  await jobs.startBackfill(projectId, 1);
  await jobs.youtubeTick();
  const windows = await db.select().from(schema.youtubeCollectionWindows).where(eq(schema.youtubeCollectionWindows.projectId, projectId));
  assert.ok(windows.some(({ status }) => status === 'split'));
  assert.ok(windows.every(({ status }) => ['split', 'done'].includes(status)));
  assert.equal((await db.select().from(schema.youtubeVideos)).length, 400);
});

test('a day too full even at one hour is reported as partial, with a fixed number of extra searches', async () => {
  const { db, schema, jobs, saveYoutubeSettings, projectId } = await setup('Runaway');
  await saveYoutubeSettings({ splitAfterPages: 1, maxPages: 2, minWindowHours: 12 });
  fake.videos = Array.from({ length: 300 }, (_, i) => ({ id: `runa${String(i).padStart(7, '0')}`, title: `one8 ${i}`, at: new Date(yesterday() + i * 1000) }));
  await jobs.startBackfill(projectId, 1);
  await jobs.youtubeTick();
  const windows = await db.select().from(schema.youtubeCollectionWindows).where(eq(schema.youtubeCollectionWindows.projectId, projectId));
  assert.equal(windows.filter(({ priority }) => priority === 5).length, 2);
  assert.equal(windows.length, 1 + 2 + 2);
  assert.equal(windows.filter(({ status, priority }) => status === 'partial' && priority === 4).length, 1);
});

test('used-up quota stops everything, keeps the page reached, and carries on after the reset', async () => {
  const { db, schema, jobs, projectId } = await setup('Quota');
  const { setMeta } = await import('../lib/db');
  fake.videos = Array.from({ length: 120 }, (_, i) => ({ id: `quot${String(i).padStart(7, '0')}`, title: `one8 ${i}`, at: new Date(yesterday() + i * 60_000) }));
  fake.fail = (url) => url.searchParams.get('pageToken') === '50' ? { status: 403, body: { error: { message: 'quota', errors: [{ reason: 'quotaExceeded' }] } } } : null;
  await jobs.startBackfill(projectId, 2);
  assert.equal((await jobs.youtubeTick()).reason, 'quota');
  const w = schema.youtubeCollectionWindows;
  const [stopped] = await db.select().from(w).where(and(eq(w.projectId, projectId), eq(w.status, 'quota')));
  assert.deepEqual([stopped.pages, stopped.pageToken], [1, '50']);
  const before = fake.calls.length;
  await jobs.youtubeTick();
  assert.equal(fake.calls.length, before);
  fake.fail = null;
  await setMeta('youtube_quota_block', null);
  await db.update(w).set({ nextTryAt: new Date(0) }).where(eq(w.id, stopped.id));
  fake.calls = [];
  await jobs.youtubeTick();
  const searches = fake.calls.filter((url) => url.pathname.endsWith('/search') && url.searchParams.get('publishedAfter') === rfc3339(stopped.startAt));
  assert.deepEqual(searches.map((url) => url.searchParams.get('pageToken')), ['50', '100']);
  assert.equal((await db.select().from(schema.youtubeVideos)).length, 120);
});

test('a used-up daily search limit waits for the reset, and is not tried again as a short limit', async () => {
  const { db, schema, jobs, projectId } = await setup('Day limit');
  const { setMeta } = await import('../lib/db');
  fake.calls = [];
  fake.fail = () => ({ status: 429, body: { error: { message: "Quota exceeded for quota metric 'Search Queries' and limit 'Search Queries per day'.", errors: [{ reason: 'rateLimitExceeded' }] } } });
  await jobs.startBackfill(projectId, 3);
  assert.equal((await jobs.youtubeTick()).reason, 'quota');
  assert.equal(fake.calls.length, 1);
  const w = schema.youtubeCollectionWindows;
  assert.deepEqual((await db.select().from(w).where(and(eq(w.projectId, projectId), eq(w.status, 'failed')))), []);
  fake.fail = null;
  await setMeta('youtube_quota_block', null);
});

test('a backfill cannot use the searches kept for the schedule, and scheduled work goes first', async () => {
  const { db, schema, jobs, saveYoutubeSettings, projectId } = await setup('Reserve');
  await saveYoutubeSettings({ searchesPerDay: 5, reservedSearches: 3 });
  await jobs.startBackfill(projectId, 30);
  await jobs.collectNow(projectId, 'daily');
  await jobs.youtubeTick();
  const done = await db.select().from(schema.youtubeCollectionWindows).where(and(eq(schema.youtubeCollectionWindows.projectId, projectId), eq(schema.youtubeCollectionWindows.status, 'done')));
  assert.deepEqual(done.map(({ priority }) => priority).toSorted(), [1, 4, 4]);
  assert.equal(done.toSorted((a, b) => a.finishedAt!.getTime() - b.finishedAt!.getTime())[0].priority, 1);
});

test('a failure is tried again later and a stopped worker resumes its window', async () => {
  const { db, schema, jobs, projectId } = await setup('Failure');
  fake.fail = (url) => url.pathname.endsWith('/search') ? { status: 500, body: {} } : null;
  await jobs.startBackfill(projectId, 1);
  await jobs.youtubeTick();
  const w = schema.youtubeCollectionWindows;
  let [row] = await db.select().from(w).where(eq(w.projectId, projectId));
  assert.equal(row.status, 'failed');
  assert.ok(row.nextTryAt! > new Date());
  assert.equal(fake.calls.length, 4);
  fake.fail = null;
  await db.update(w).set({ status: 'running' }).where(eq(w.id, row.id));
  await jobs.youtubeTick();
  [row] = await db.select().from(w).where(eq(w.id, row.id));
  assert.equal(row.status, 'done');
});

test('one video belongs to several brands but is stored once, and a person’s decision stays', async () => {
  const { db, schema, jobs, projectId } = await setup('Brand A');
  const [other] = await db.insert(schema.projects).values({ name: 'Brand B' }).returning();
  await db.insert(schema.youtubeBrandSettings).values({ projectId: other.id, active: true, comments: false });
  await db.insert(schema.youtubeKeywordGroups).values({ projectId: other.id, name: 'Brand', terms: ['HOKA'] });
  fake.videos = [{ id: 'shared00001', title: 'one8 vs HOKA', at: new Date(yesterday()) }];
  for (const id of [projectId, other.id]) await jobs.startBackfill(id, 1);
  await jobs.youtubeTick();
  assert.equal((await db.select().from(schema.youtubeVideos)).length, 1);
  const links = schema.youtubeBrandVideos;
  assert.equal((await db.select().from(links).where(eq(links.videoId, 'shared00001'))).length, 2);
  await db.update(links).set({ review: 'rejected', relevant: false, category: 'irrelevant' }).where(and(eq(links.projectId, projectId), eq(links.videoId, 'shared00001')));
  await jobs.recheckDays(projectId, [addDays(istDay(new Date()), -1)], 'again');
  await jobs.youtubeTick();
  const [kept] = await db.select().from(links).where(and(eq(links.projectId, projectId), eq(links.videoId, 'shared00001')));
  assert.equal(kept.relevant, false);
  const mentionRows = await db.select({ p: schema.mentions.projectId }).from(schema.mentions).where(eq(schema.mentions.externalId, 'shared00001'));
  assert.deepEqual(mentionRows.map(({ p }) => p), [other.id]);
});

test('watched channels are read from their uploads without using a search', async () => {
  const { db, schema, jobs, projectId } = await setup('Channels');
  await db.insert(schema.youtubeBrandChannels).values({ projectId, channelId: 'UCown', role: 'official', status: 'active' });
  await db.update(schema.youtubeKeywordGroups).set({ active: false }).where(eq(schema.youtubeKeywordGroups.projectId, projectId));
  fake.videos = [{ id: 'upload00001', title: 'Match day', at: new Date(yesterday()), channel: 'UCown' }, { id: 'upload00002', title: 'Old', at: new Date(Date.now() - 200 * 86_400_000), channel: 'UCown' }];
  await jobs.collectNow(projectId, 'manual');
  await jobs.youtubeTick();
  const found = await db.select().from(schema.youtubeBrandVideos).where(eq(schema.youtubeBrandVideos.projectId, projectId));
  assert.deepEqual(found.map(({ videoId, category, sources }) => [videoId, category, sources]), [['upload00001', 'official', ['channel']]]);
  assert.equal(fake.calls.some((url) => url.pathname.endsWith('/search')), false);
});

test('comments and replies are kept, turned-off comments are remembered, deleted videos leave everywhere', async () => {
  const { db, schema, jobs, projectId } = await setup('Comments');
  fake.videos = ['comment0001', 'comment0002'].map((id) => ({ id, title: 'one8 bag', at: new Date(yesterday()) }));
  fake.commentsOff.add('comment0002');
  await jobs.startBackfill(projectId, 1);
  await jobs.youtubeTick();
  assert.equal(await jobs.readComments('comment0001'), 2);
  assert.equal(await jobs.readComments('comment0002'), 0);
  const [off] = await db.select().from(schema.youtubeVideos).where(eq(schema.youtubeVideos.videoId, 'comment0002'));
  assert.equal(off.commentsOff, true);
  fake.gone.add('comment0001');
  await db.update(schema.youtubeVideos).set({ refreshedAt: sql`now() - interval '2 days'` });
  const { youtubeSettings } = await import('../lib/youtube/settings');
  assert.deepEqual(await jobs.refreshVideos(await youtubeSettings()), { refreshed: 1, removed: 1 });
  assert.equal((await db.select().from(schema.youtubeComments)).length, 0);
  assert.deepEqual((await db.select().from(schema.mentions).where(eq(schema.mentions.projectId, projectId))).map(({ externalId }) => externalId), ['comment0002']);
  await db.update(schema.youtubeVideos).set({ refreshedAt: sql`now() - interval '31 days'` });
  assert.equal(await jobs.applyRetention(), 1);
  assert.equal((await db.select().from(schema.youtubeVideos)).length, 0);
});

test('videos the app already had join the engine and are not dropped by a rule', async () => {
  const { db, schema, jobs, projectId } = await setup('Earlier');
  fake.videos = [{ id: 'earlier0001', title: 'Unrelated title', at: new Date(yesterday()) }];
  await db.insert(schema.mentions).values({ projectId, source: 'youtube', kind: 'post', externalId: 'earlier0001', content: 'x', publishedAt: new Date(yesterday()) });
  await jobs.youtubeTick();
  const [link] = await db.select().from(schema.youtubeBrandVideos).where(eq(schema.youtubeBrandVideos.videoId, 'earlier0001'));
  assert.deepEqual([link.relevant, link.sources], [false, ['earlier']]);
  assert.equal((await db.select().from(schema.mentions).where(eq(schema.mentions.projectId, projectId))).length, 1);
});

test('the API key never reaches the error log', async () => {
  const { db, schema, jobs, projectId } = await setup('Key');
  fake.fail = () => ({ status: 400, body: { error: { message: 'Bad key test-key', errors: [{ reason: 'badRequest' }] } } });
  await jobs.startBackfill(projectId, 1);
  await jobs.youtubeTick();
  const errors = await db.select().from(schema.youtubeErrorLogs);
  assert.ok(errors.some(({ message }) => message.includes('[key]')));
  assert.ok(errors.every(({ message }) => !message.includes('test-key')));
});

test('a day counts as completed only when every present search covered all of it', async () => {
  const { cellState } = await import('../lib/youtube/report');
  const day = '2026-12-10', from = dayStart(day), end = dayStart(addDays(day, 1)), noon = new Date(from.getTime() + 12 * 3_600_000), now = new Date('2026-12-20T00:00:00Z');
  const span = (query: string, status: string, startAt = from, endAt = end, kind = 'backfill', priority = 4) => ({ query, status, startAt, endAt, kind, priority });
  assert.equal(cellState([], ['a'], day, now), 'none');
  assert.equal(cellState([span('a', 'done')], ['a'], day, now), 'done');
  assert.equal(cellState([span('a', 'done')], ['a', 'b'], day, now), 'partial');
  assert.equal(cellState([span('a', 'split'), span('a', 'done', from, noon), span('a', 'done', noon, end)], ['a'], day, now), 'done');
  assert.equal(cellState([span('a', 'split'), span('a', 'done', from, noon), span('a', 'pending', noon, end)], ['a'], day, now), 'pending');
  assert.equal(cellState([span('a', 'failed')], ['a'], day, now), 'failed');
  assert.equal(cellState([span('a', 'quota')], ['a'], day, now), 'quota');
  assert.equal(cellState([span('a', 'done'), span('a', 'pending', from, end, 'reconcile', 3)], ['a'], day, now), 'recheck');
});
