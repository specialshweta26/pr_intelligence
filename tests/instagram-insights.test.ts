import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { eq } from 'drizzle-orm';

const dir = mkdtempSync(join(tmpdir(), 'agilitas-insights-'));
before(() => {
  Object.assign(process.env, { PGLITE_DIR: dir, META_ACCESS_TOKEN: 'fixture-only' });
  delete process.env.DATABASE_URL; delete process.env.DEMO_MODE;
});
after(() => rmSync(dir, { recursive: true, force: true }));

const account = '70300000';
const now = new Date('2026-12-16T09:00:00Z');
const breakdown = (name: string, results: Record<string, number>) => ({ name, total_value: { breakdowns: [{ results: Object.entries(results).map(([key, value]) => ({ dimension_values: [key], value })) }] } });

test('daily figures, ads, late followers and stories are stored, and a missing figure never becomes zero', async (t) => {
  const { getDb } = await import('../lib/db');
  const { instagramDays, instagramOwnedAccounts, instagramStories, projects } = await import('../lib/db/schema');
  const { collectInstagramInsights, getInstagramInsights } = await import('../lib/instagram-insights');
  const { instagramReport, storyTotals } = await import('../lib/instagram-report');
  let stories = [{ id: '80300000', media_type: 'VIDEO', timestamp: '2026-12-16T03:00:00+0000', permalink: 'https://www.instagram.com/stories/brand/1' }];
  let dayReads = 0;
  t.mock.method(globalThis, 'fetch', async (input: string | URL) => {
    const url = new URL(input);
    const path = url.pathname.replace('/v21.0/', '');
    const metric = url.searchParams.get('metric') ?? '';
    const split = url.searchParams.get('breakdown');
    const end = new Date(Number(url.searchParams.get('until')) * 1000).toISOString().slice(0, 10);
    if (path === `${account}/stories`) return Response.json({ data: stories });
    if (path === '80300000/insights') return Response.json({ data: split ? [breakdown('navigation', { tap_forward: 60, tap_exit: 25 })]
      : [{ name: 'reach', values: [{ value: 80 }] }, { name: 'views', values: [{ value: 100 }] }] });
    if (metric === 'follower_demographics') return split === 'city' ? Response.json({ error: { code: 1 } }, { status: 400 }) : Response.json({ data: [breakdown(metric, { IN: 5, US: 9 })] });
    if (metric === 'follows_and_unfollows') return Response.json({ data: [breakdown(metric, end >= '2026-12-15' ? {} : { FOLLOWER: 7, NON_FOLLOWER: 2 })] });
    if (metric === 'views') return Response.json({ data: [breakdown(metric, { AD: 70, POST: 30 })] });
    if (metric === 'reach' && split) return Response.json({ data: [breakdown(metric, split === 'follow_type' ? { FOLLOWER: 10, NON_FOLLOWER: 40 } : { AD: 30, POST: 25 })] });
    if (metric.startsWith('reach,views')) { dayReads++; return Response.json({ data: [{ name: 'reach', total_value: { value: 50 } }, { name: 'views', total_value: { value: 100 } }] }); }
    return Response.json({ data: [{ name: 'reach', total_value: { value: 300 } }, { name: 'accounts_engaged', total_value: { value: 12 } }] });
  });
  const db = await getDb();
  const [project] = await db.insert(projects).values({ name: 'Insights test', keywords: ['brand'] }).returning();
  await db.insert(instagramOwnedAccounts).values({ projectId: project.id, accountId: account, username: 'brand' });

  assert.deepEqual(await collectInstagramInsights(project, account, { now }), { days: 30, stories: 1, issues: ['Follower profile: Meta HTTP 400 / code 1'] });
  const days = new Map((await db.select().from(instagramDays).where(eq(instagramDays.projectId, project.id))).map(({ day, metrics }) => [day, metrics]));
  assert.deepEqual([...days.keys()].sort().slice(-1), ['2026-12-16']);
  assert.deepEqual(days.get('2026-12-14'), { reach: 50, views: 100, reachFollowers: 10, reachOthers: 40, viewsAds: 70, newFollowers: 7, unfollows: 2 });
  assert.ok(!('newFollowers' in days.get('2026-12-16')!), 'followers that Meta has not counted yet stay empty');
  const insights = await getInstagramInsights(project.id, account);
  assert.deepEqual(insights?.followers.country, [{ label: 'US', value: 9 }, { label: 'IN', value: 5 }]);
  assert.deepEqual(insights?.windows[7], { start: '2026-12-09', end: '2026-12-15', reach: 300, engaged: 12, reachFollowers: 10, reachOthers: 40, reachAds: 30 });

  // The next reading continues with older days, and settled days are not read again.
  dayReads = 0;
  stories = [];
  await collectInstagramInsights(project, account, { now: new Date(now.getTime() + 3_600_000) });
  assert.equal(dayReads, 30);
  assert.equal((await db.select().from(instagramDays).where(eq(instagramDays.projectId, project.id))).length, 60);
  const [story] = await db.select().from(instagramStories).where(eq(instagramStories.projectId, project.id));
  assert.deepEqual(story.metrics, { reach: 80, views: 100, tapsForward: 60, tapsBack: 0, exits: 25, swipesForward: 0 });
  assert.equal(storyTotals([story]).stayed, 75);
  assert.equal(storyTotals([story]).replies, null);

  const report = await instagramReport(project, account, { start: '2026-12-10', end: '2026-12-16', previousStart: '2026-12-03', previousEnd: '2026-12-09', from: '2026-12-09T18:30:00.000Z', to: '2026-12-16T18:30:00.000Z' });
  assert.deepEqual(report.summary('views'), { total: 700, days: 7, average: 100, change: 0 });
  // The newest day was read an hour after it ended, so it is marked and left out of comparisons.
  assert.deepEqual(report.days.filter(({ counting }) => counting).map(({ day }) => day), ['2026-12-16']);
  const { daySummary } = await import('../lib/instagram-report');
  const week = (views: number, counting?: boolean) => ({ day: '2026-12-01', metrics: { views }, counting });
  assert.deepEqual(daySummary([week(100), week(100), week(5, true)], [week(50), week(50), week(50)], 'views', 3), { total: 205, days: 3, average: 100, change: 100 });
  assert.equal(report.summary('newFollowers').total, 35);
  // Once the history is filled, two hours later only the unfinished day is read again.
  await collectInstagramInsights(project, account, { now: new Date(now.getTime() + 3_600_000) });
  dayReads = 0;
  await collectInstagramInsights(project, account, { now: new Date(now.getTime() + 2 * 3_600_000) });
  assert.equal(dayReads, 1);
  assert.equal(report.summary('websiteClicks').total, null);
  assert.equal(report.stories.length, 1);
  await db.delete(projects).where(eq(projects.id, project.id));
});

test('post figures use likes and comments over reach, and skip posts without reach', async () => {
  const { bestOf, engagementRate, postTotals } = await import('../lib/instagram-report');
  const post = (id: string, likes: number | null, comments: number | null, reach: number | null, format: 'reel' | 'image', date: string, watch?: [number, number]) =>
    ({ id, likes, comments, reach, format, date, url: null, title: id, saves: null, shares: null, averageWatchMs: watch?.[0], totalWatchMs: watch?.[1] });
  const posts = [post('a', 764, 150, 31_740, 'reel', '2026-12-15T05:32:00Z', [4000, 40_000]), post('b', 200, 0, null, 'image', '2026-12-13T05:02:00Z'), post('c', null, null, 500, 'image', '2026-12-11T05:02:00Z')];
  assert.equal(engagementRate(posts)!.toFixed(2), '2.88');
  const totals = postTotals(posts);
  assert.deepEqual([totals.posts, totals.engagement, totals.perPost, totals.saves, totals.averageWatchMs], [3, 1114, 557, null, 4000]);
  const best = bestOf(posts);
  assert.deepEqual([best.post?.id, best.format?.label, best.hour?.label], ['a', 'reel', '11']);
});
