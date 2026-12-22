import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { intelligenceScope } from '../lib/intelligence-scope';
import type { IntelligenceContext } from '../lib/intelligence-query';

const dir = mkdtempSync(join(tmpdir(), 'agilitas-youtube-group-'));
before(() => { process.env.PGLITE_DIR = dir; delete process.env.DATABASE_URL; delete process.env.DEMO_MODE; });
after(() => rmSync(dir, { recursive: true, force: true }));

test('a link saved before YouTube had its own type still opens the videos', () => {
  assert.equal(intelligenceScope({ kind: 'post', source: 'youtube' }).kind, 'video');
  assert.equal(intelligenceScope({ kind: 'post', source: 'instagram' }).kind, 'post');
});

test('YouTube is a type of its own, and stays out of sentiment and growth until it may be used', async () => {
  const { getDb } = await import('../lib/db');
  const { mentions, projects, youtubeBrandSettings, youtubeCollectionJobs, youtubeCollectionWindows, youtubeKeywordGroups } = await import('../lib/db/schema');
  const { baselines, getBrandPulse, getIntelligenceEvidence, getSplitPulse, hasBaseline } = await import('../lib/intelligence-query');
  const { netSentiment, rateable, snapshotOf, tally } = await import('../lib/portfolio');
  const { trendPoints } = await import('../lib/trend');
  const { saveYoutubeSettings, youtubeSettings } = await import('../lib/youtube/settings');
  const { searchQueries } = await import('../lib/youtube/windows');
  const db = await getDb();
  const [project] = await db.insert(projects).values({ name: 'Group test' }).returning();
  const now = Date.now(), day = 86_400_000;
  const item = (externalId: string, source: string, kind: 'article' | 'post', sentiment: string | null, age = 0) => ({ projectId: project.id, externalId, source, kind, sentiment, sentimentScore: 0.5, content: `Text ${externalId}`,
    topics: ['launch'], engagement: { likes: 10 }, url: `https://example.com/${externalId}`, publishedAt: new Date(now - 60_000 - age * day), fetchedAt: new Date(now - 60 * day) });
  await db.insert(mentions).values([item('a', 'googlenews', 'article', 'positive'), item('p', 'reddit', 'post', 'negative'), item('v1', 'youtube', 'post', 'positive'), item('v2', 'youtube', 'post', null),
    ...Array.from({ length: 6 }, (_, i) => item(`old${i}`, i ? 'youtube' : 'reddit', 'post', 'positive', 8))]);
  const scope = { ...intelligenceScope({ period: '7d', market: 'all' }), brand: project.id };
  const context: IntelligenceContext = { project, scope };
  const total = async (filters: Partial<typeof scope> = {}, metric?: 'interactions' | 'sentiment' | 'videos') => (await getIntelligenceEvidence({ project, scope: { ...scope, ...filters } }, { page: 1, metric })).total;
  const sides = async () => { const rows = (await getBrandPulse(context)).filter(({ section }) => section === 'side'); return { all: tally(rows), video: tally(rows.filter(({ kind }) => kind === 'video')), post: tally(rows.filter(({ kind }) => kind === 'post')) }; };

  // Without the day-by-day engine the videos are ordinary items, only listed apart.
  assert.deepEqual([(await sides()).all.items, (await sides()).post.items, (await sides()).video.items, (await sides()).video.positive], [4, 1, 2, 1]);
  assert.deepEqual([await total(), await total({ kind: 'post' }), await total({ kind: 'video' }), await total({}, 'videos')], [4, 1, 2, 2]);
  assert.equal(await hasBaseline(context), true);

  await db.insert(youtubeBrandSettings).values({ projectId: project.id, active: true, targetCountries: [] });
  await db.insert(youtubeKeywordGroups).values({ projectId: project.id, name: 'Brand', terms: ['group test'] });
  await saveYoutubeSettings({ enabled: true });
  const { all, video, post } = await sides();
  assert.deepEqual([all.items, post.items, video.items], [4, 1, 2], 'nothing is lost from the total');
  assert.deepEqual([rateable(video), video.interactions, netSentiment(all)], [0, null, 0], 'the old scores of videos are left out');
  assert.equal((await getBrandPulse(context)).some(({ section, kind }) => kind === 'video' && ['theme', 'topic'].includes(section)), false);
  assert.deepEqual([await total({ sentiment: 'positive' }), await total({ sentiment: 'unclassified' }), await total({}, 'sentiment'), await total({}, 'interactions')], [1, 0, 2, 1]);
  for (const row of (await getSplitPulse(context, 'platform')).filter(({ section, items }) => section === 'side' && Number(items)))
    assert.equal(Number(row.items), await total({ source: row.detail!, kind: row.kind }), row.detail!);

  // Six earlier videos are known, but their days were not searched, so nothing that holds YouTube is compared.
  assert.deepEqual(await baselines(context), { base: true, video: false });
  assert.deepEqual([await hasBaseline(context), await hasBaseline({ project, scope: { ...scope, kind: 'article' } }), await hasBaseline({ project, scope: { ...scope, source: 'reddit' } })], [false, true, true]);
  const snapshot = async () => snapshotOf({ ...context, accounts: [], instagramAccounts: [], homeAccounts: [] } as unknown as Parameters<typeof snapshotOf>[0], scope);
  const before = await snapshot();
  assert.deepEqual([before.videoWithheld, before.comparedWithoutVideo, before.compared.items, before.compared.previous, before.videos.length], [true, true, 2, 1, 2]);
  const blank = trendPoints(scope, [{ key: 'video', rows: before.slots.filter(({ kind }) => kind === 'video'), href: () => '', compared: before.videoBaseline }]);
  assert.ok(blank.every(({ values }) => values.video.previous === null));

  const [job] = await db.insert(youtubeCollectionJobs).values({ kind: 'backfill' }).returning();
  const groups = await db.select().from(youtubeKeywordGroups);
  const [{ query }] = searchQueries(groups, [], (await youtubeSettings()).termsPerSearch);
  await db.insert(youtubeCollectionWindows).values({ jobId: job.id, projectId: project.id, query, priority: 3, day: scope.previousStart, startAt: new Date(scope.previousFrom), endAt: new Date(scope.from), status: 'done' });
  assert.deepEqual([(await baselines(context)).video, await hasBaseline(context), (await snapshot()).compared.previous], [true, true, 6]);

  await saveYoutubeSettings({ derivedAnalysisApproved: true });
  const approved = (await sides()).video;
  assert.deepEqual([rateable(approved), approved.positive, approved.interactions], [2, 1, 20]);
});

test('Listening counts each type as its evidence link does', async () => {
  const { getDb } = await import('../lib/db');
  const { mentions, projects } = await import('../lib/db/schema');
  const { listeningChannels, listeningData } = await import('../lib/data');
  const { getIntelligenceEvidence } = await import('../lib/intelligence-query');
  const db = await getDb();
  const [project] = await db.insert(projects).values({ name: 'Listening test' }).returning();
  const item = (externalId: string, source: string, kind: 'article' | 'post', url: string, minutes = 1, sentiment = 'neutral') => ({ projectId: project.id, externalId, source, kind, url, sentiment, content: 'Words',
    publishedAt: new Date(Date.now() - 3_600_000), fetchedAt: new Date(Date.now() - minutes * 60_000) });
  await db.insert(mentions).values([item('a', 'googlenews', 'article', 'https://example.com/a'), item('p', 'reddit', 'post', 'https://example.com/p', 9), item('copy', 'instagram', 'post', 'https://example.com/p#top', 1, 'positive'),
    item('i', 'instagram', 'post', 'https://example.com/i'), item('v', 'youtube', 'post', 'https://example.com/v')]);
  const listed = async (filters: Parameters<typeof listeningData>[1]) => (await listeningData(project.id, filters)).total;
  const scope = { ...intelligenceScope({ period: '7d', market: 'all' }), brand: project.id };
  for (const [kind, expected] of [['article', 1], ['post', 2], ['video', 1]] as const) {
    assert.equal(await listed({ kind }), expected, kind);
    assert.equal((await getIntelligenceEvidence({ project, scope: { ...scope, kind } }, { page: 1 })).total, expected, kind);
  }
  // The later copy is left out before any other filter, so filtering cannot bring it back.
  assert.deepEqual([await listed({ kind: 'post', sentiment: 'positive' }), await listed({ kind: 'post', source: 'instagram' }), await listed({})], [0, 1, 5]);
  assert.deepEqual((await listeningChannels(project.id, { kind: 'post' })).map(({ source, posts }) => [source, posts]), [['instagram', 1], ['reddit', 1]]);
  assert.deepEqual((await listeningChannels(project.id, {})).map(({ source, posts }) => [source, posts]), [['instagram', 2], ['reddit', 1], ['youtube', 1]]);
});

test('YouTube shows how its own engine is doing, not the last result of the search it replaced', async () => {
  const { getDb, setMeta } = await import('../lib/db');
  const { projects, youtubeBrandSettings, youtubeCollectionJobs, youtubeCollectionWindows } = await import('../lib/db/schema');
  const { saveYoutubeSettings } = await import('../lib/youtube/settings');
  const { sourceStatuses } = await import('../lib/youtube/status');
  const db = await getDb();
  const [project, other] = await db.insert(projects).values([{ name: 'Status test' }, { name: 'No engine' }]).returning();
  await setMeta('source_status', { youtube: { ok: false, count: 0, error: 'timeout', at: '2026-01-01T00:00:00.000Z' }, reddit: { ok: true, count: 3, at: '2026-01-01T00:00:00.000Z' } });
  const youtube = async (id = project.id) => (await sourceStatuses(id))?.youtube;
  await saveYoutubeSettings({ enabled: false });
  assert.equal((await youtube())?.error, 'timeout', 'without the engine the general search still reports');
  await saveYoutubeSettings({ enabled: true });
  await db.insert(youtubeBrandSettings).values({ projectId: project.id, active: true });
  assert.equal(await youtube(), undefined, 'nothing searched yet');
  assert.equal((await sourceStatuses(project.id))?.reddit.count, 3);
  assert.equal((await youtube(other.id))?.error, 'timeout');

  const [job] = await db.insert(youtubeCollectionJobs).values({ kind: 'daily' }).returning();
  const search = (hour: number, status: string, more: Partial<typeof youtubeCollectionWindows.$inferInsert> = {}) => db.insert(youtubeCollectionWindows).values({ jobId: job.id, projectId: project.id, query: 'x', priority: 1, day: '2026-02-01',
    startAt: new Date('2026-02-01T00:00:00Z'), endAt: new Date('2026-02-02T00:00:00Z'), status, startedAt: new Date(Date.UTC(2026, 1, 2, hour)), finishedAt: status === 'failed' ? null : new Date(Date.UTC(2026, 1, 2, hour, 5)), ...more });
  await search(1, 'done', { newToBrand: 4 });
  await search(2, 'failed', { channelId: 'gone', query: null, error: 'playlistNotFound' });
  await search(3, 'quota');
  assert.deepEqual(await youtube(), { ok: true, count: 4, error: undefined, at: '2026-02-02T01:05:00.000Z', lastOkAt: '2026-02-02T01:05:00.000Z' });
  await search(4, 'failed', { error: 'bad key' });
  assert.deepEqual(await youtube(), { ok: false, count: 4, error: 'bad key', at: '2026-02-02T04:00:00.000Z', lastOkAt: '2026-02-02T01:05:00.000Z' });
  await search(5, 'done', { newToBrand: 1 });
  assert.equal((await youtube())?.ok, true);
});
