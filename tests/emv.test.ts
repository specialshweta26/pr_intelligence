import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'agilitas-emv-'));
before(() => { process.env.PGLITE_DIR = dir; delete process.env.DATABASE_URL; delete process.env.DEMO_MODE; });
after(() => rmSync(dir, { recursive: true, force: true }));

test('social views are valued at what the rupee ad accounts pay, once there is enough data', async () => {
  const { getDb } = await import('../lib/db');
  const { adAccounts, adDays, ads, projects } = await import('../lib/db/schema');
  const { socialCpm } = await import('../lib/emv');
  const db = await getDb();
  const [project] = await db.insert(projects).values({ name: 'Value test' }).returning();
  const spend = async (id: string, currency: string, amount: number, impressions: number) => {
    await db.insert(adAccounts).values({ accountId: id, projectId: project.id, handle: '1', name: id, currency, timezone: 'Asia/Kolkata' });
    await db.insert(ads).values({ adId: id, accountId: id, name: id, campaignId: id, campaign: id, adset: id });
    await db.insert(adDays).values({ adId: id, day: '2026-12-01', platform: 'instagram', spend: amount, impressions, clicks: 0, purchases: 0, value: 0 });
  };
  assert.deepEqual(await socialCpm(), { rate: 100, paid: false });
  await spend('dollars', 'USD', 9_000, 1_000_000);
  await spend('small', 'INR', 2_500, 50_000);
  assert.deepEqual(await socialCpm(), { rate: 100, paid: false });
  await spend('large', 'INR', 10_000, 200_000);
  assert.deepEqual(await socialCpm(), { rate: 50, paid: true });
});

test('Instagram views use the number measured on own posts, then all handles, then the assumption', async () => {
  const { viewRate } = await import('../lib/emv');
  const posts = (count: number, views: number | null) => Array.from({ length: count }, (_, id) => ({ id: String(id), date: null, url: null, title: '', format: 'IMAGE', likes: 80, comments: 10, reach: null, saves: null, shares: null, views }));
  assert.deepEqual(viewRate(posts(5, 5_000), posts(9, 1_000)), { posts: 5, rate: 50, basis: 'brand' });
  assert.deepEqual(viewRate(posts(4, 5_000), posts(9, 1_000)), { posts: 9, rate: 10, basis: 'group' });
  assert.deepEqual(viewRate(posts(9, null), []), { rate: 30, basis: 'assumed', posts: 0 });
});

test('the report compares own posts with hashtag posts and leaves own posts out of the value', async () => {
  const { getDb, setMeta } = await import('../lib/db');
  const { instagramOwnedAccounts, mentions, projects } = await import('../lib/db/schema');
  const { emvReport } = await import('../lib/emv');
  const db = await getDb();
  const [project] = await db.insert(projects).values({ name: 'Own and others' }).returning();
  const accountId = '17840000000000002';
  const now = new Date(Date.now() - 60_000);
  await db.insert(instagramOwnedAccounts).values({ projectId: project.id, accountId, username: 'own_test' });
  await setMeta(`owned-instagram:snapshot:${project.id}:${accountId}`, { checkedAt: now.toISOString(), username: 'own_test', followers: 1, mediaCount: 5, dailyReach: [], page: null, issues: [],
    posts: Array.from({ length: 5 }, (_, id) => ({ id: String(id), date: now.toISOString(), url: null, title: '', format: 'IMAGE', likes: 80, comments: 10, reach: null, saves: null, shares: null, views: 5_000 })) });
  const post = (externalId: string, likes: number) => ({ projectId: project.id, source: 'instagram', kind: 'post' as const, externalId, content: externalId, publishedAt: now, sentiment: 'positive', engagement: { likes }, engagementScore: likes });
  await db.insert(mentions).values([post('popular', 100), post('quiet', 1)]);
  const { instagram, emv } = await emvReport(project.id);
  assert.deepEqual([instagram.rate, instagram.basis], [50, 'brand']);
  assert.deepEqual([instagram.own.posts, instagram.own.views], [5, 25_000]);
  assert.deepEqual([instagram.others.posts, instagram.others.views, instagram.others.atMinimum], [2, 5_200, 1]);
  assert.equal(instagram.others.emv, emv);
});

test('a news article counts its outlet’s unique visitors, then its tier’s typical value, then the standard figure', async () => {
  const { potentialReach, newsReachTable, readDuration } = await import('../lib/news-views');
  const outlet = (key: string, tier: number | null, audience: number | null, more: { indiaShare?: number; uniqueVisitors?: number } = {}) =>
    ({ key, tier, audience, indiaShare: more.indiaShare ?? null, uniqueVisitors: more.uniqueVisitors ?? null });
  const reach = potentialReach(outlet('a', 1, 59_500_000))!;
  assert.deepEqual([Math.round(reach.low / 1e4) / 100, Math.round(reach.high / 1e4) / 100], [11.02, 16.08]);
  assert.deepEqual(potentialReach(outlet('b', 1, 59_500_000, { uniqueVisitors: 12_000_000, indiaShare: 50 })), { low: 6_000_000, high: 6_000_000 }, 'a measured figure wins, kept to India');
  assert.equal(potentialReach(outlet('c', 1, null)), null);
  const table = newsReachTable([outlet('a', 1, 5_400_000), outlet('b', 1, 10_800_000), outlet('c', 1, null), outlet('d', 2, null)]);
  const rounded = ({ low, high, basis }: { low: number; high: number; basis: string }) => ({ low: Math.round(low), high: Math.round(high), basis });
  assert.deepEqual(rounded(table.reachFor('a')), { low: 1_000_000, high: 1_459_459, basis: 'outlet' });
  assert.deepEqual(rounded(table.reachFor('c')), { low: 1_500_000, high: 2_189_189, basis: 'tier' }, 'the median of the measured tier 1 outlets');
  assert.deepEqual(table.reachFor('d'), { low: 5_000, high: 5_000, basis: 'flat' });
  assert.deepEqual(['00:04:12', '4:12', '252', '', '1:2:3:4', 'x'].map(readDuration), [252, 252, 252, null, null, null]);
});

test('media value counts each article with its outlet’s views', async () => {
  const { getDb } = await import('../lib/db');
  const { mentions, outlets, projects } = await import('../lib/db/schema');
  const { emvReport } = await import('../lib/emv');
  const db = await getDb();
  const [project] = await db.insert(projects).values({ name: 'News value' }).returning();
  await db.insert(outlets).values([{ key: 'mint', name: 'Mint', tier: 1, audience: 2_000_000, audienceSource: 'Test', uniqueVisitors: 4_000 },
    { key: 'the hindu', name: 'The Hindu', tier: 1 }]);
  const article = (externalId: string, community: string) => ({ projectId: project.id, source: 'newsapi', kind: 'article' as const, externalId, content: externalId, community,
    url: `https://example.com/${externalId}`, publishedAt: new Date(Date.now() - 60_000), sentiment: 'positive' });
  await db.insert(mentions).values([article('measured', 'Mint'), article('tier', 'The Hindu'), article('unknown', 'Small Blog')]);
  const report = await emvReport(project.id);
  assert.deepEqual([report.news.outlet.articles, report.news.tier.articles, report.news.flat.articles], [1, 1, 1]);
  assert.equal(report.impressions, 4_000 + 4_000 + 5_000);
  assert.equal(report.emv, Math.round(13_000 / 1000 * 165));
});

test('an article found by two news sources is valued once', async () => {
  const { getDb } = await import('../lib/db');
  const { mentions, projects } = await import('../lib/db/schema');
  const { emvReport } = await import('../lib/emv');
  const db = await getDb();
  const [project] = await db.insert(projects).values({ name: 'One copy' }).returning();
  const copy = (source: string, url: string) => ({ projectId: project.id, source, kind: 'article' as const, externalId: `${source}-1`, content: 'Brand opens a store', title: 'Brand opens a store',
    community: 'Small Blog', url, publishedAt: new Date(Date.now() - 60_000), sentiment: 'positive' });
  await db.insert(mentions).values([copy('newsapi', 'https://smallblog.example/store?utm_source=x'), copy('newsdata', 'https://smallblog.example/store')]);
  const report = await emvReport(project.id);
  assert.equal(report.duplicateCopies, 1);
  assert.equal(report.items, 1);
  assert.equal(report.impressions, 5_000);
});
