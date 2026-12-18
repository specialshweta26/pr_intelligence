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
