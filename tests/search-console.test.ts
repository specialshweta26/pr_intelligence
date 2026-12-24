import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { eq } from 'drizzle-orm';
import { classifier, type Words } from '../lib/search-console/classify';
import { lagged, lift } from '../lib/search-console/insights';
import { account, fakeGoogle, keyFile, property, type Fake } from './search-console-fake';

const dir = mkdtempSync(join(tmpdir(), 'agilitas-search-'));
before(() => { process.env.PGLITE_DIR = dir; delete process.env.DATABASE_URL; delete process.env.DEMO_MODE; delete process.env.GSC_SERVICE_ACCOUNT_KEY_FILE; });
after(() => rmSync(dir, { recursive: true, force: true }));

const words: Words = { brandTerms: ['acme8', 'hoka'], peopleTerms: ['jane doe'], competitorTerms: ['nike'], productTerms: ['Seam XVIII: seam xviii, seam 18'], excludeTerms: ['lottery'] };

test('searches are sorted by kind, segment and intent', () => {
  const judge = classifier(words);
  const is = (query: string, ...expected: (string | null)[]) => { const { kind, segment, intent, product } = judge(query); assert.deepEqual([kind, segment, intent, product], expected, query); };
  is('acme8', 'brand', 'brand', 'awareness', null);
  is('Acme 8 shoes', 'brand', 'category', 'consideration', 'Shoes, any kind');
  is('acme8 running shoes', 'brand', 'product', 'consideration', 'Running shoes');
  is('acme8 seam 18', 'brand', 'product', 'consideration', 'Seam XVIII');
  is('buy acme8 shoes', 'brand', 'transaction', 'purchase', 'Shoes, any kind');
  is('acme8 shoes price', 'brand', 'price', 'purchase', 'Shoes, any kind');
  is('acme8 shoes real or fake', 'brand', 'reputation', 'consideration', 'Shoes, any kind');
  is('acme8 store near me', 'brand', 'retail', 'purchase', null);
  is('acme8 return policy', 'brand', 'support', 'after', null);
  is('acme8 vs nike', 'brand', 'comparison', 'comparison', null);
  is('jane doe shoes', 'person', 'person', 'consideration', 'Shoes, any kind');
  is('best running shoes in india', 'other', 'discovery', 'consideration', 'Running shoes');
  is('buy cricket shoes', 'other', 'discovery', 'purchase', 'Cricket shoes');
  is('hoka lottery result', 'unrelated', 'unrelated', 'awareness', null);
  assert.equal(judge('hokaido travel').kind, 'other', 'a name inside a longer word is not the brand');
});

test('the lift of an event needs both weeks, and coverage is compared by its changes', () => {
  const day = (i: number) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
  const daily = new Map(Array.from({ length: 40 }, (_, i) => [day(i), i < 10 ? 100 : 150]));
  assert.deepEqual(lift(daily, day(10)), { before: 100, after: 150, change: 0.5 });
  assert.equal(lift(daily, day(3)), null);
  assert.equal(lift(daily, day(36)), null);
  const cause = new Map(Array.from({ length: 40 }, (_, i) => [day(i), (i * 7) % 11]));
  const effect = new Map([...cause].map(([key], i) => [key, i < 2 ? 0 : cause.get(day(i - 2))! * 10]));
  assert.ok(lagged(cause, effect, 2)!.value > 0.99);
  assert.ok(Math.abs(lagged(cause, effect, 0)!.value) < 0.9);
  assert.equal(lagged(new Map([...cause].slice(0, 15)), effect, 0), null, 'too few days');
});

test('a property is read day by day, continues after a limit, and is reported on complete days only', async () => {
  const { getDb, getMeta } = await import('../lib/db');
  const { projects, searchDays, searchProperties, searchTermDays, searchTerms } = await import('../lib/db/schema');
  const { keyAccounts, parseKey, readableProperties, saveKey } = await import('../lib/search-console/api');
  const { collectProperty, isDue, reclassify } = await import('../lib/search-console/collect');
  const report = await import('../lib/search-console/report');
  const { insights } = await import('../lib/search-console/insights');
  const db = await getDb();
  const [project, other] = await db.insert(projects).values([{ name: 'Acme8' }, { name: 'Placeholder' }]).returning();

  assert.equal(parseKey('{"type":"authorized_user"}'), null);
  const key = parseKey(keyFile())!;
  await saveKey(key);
  assert.deepEqual(await keyAccounts(), [account]);
  assert.ok(!JSON.stringify(await getMeta('search_console_keys_v1')).includes('PRIVATE KEY'), 'the key is not stored in the clear');

  // 40 days, the last two still changing. One search doubles in the second half of the complete days, one vanishes.
  const late = (day: string) => day >= '2026-06-20';
  const site: Fake = { first: '2026-06-01', last: '2026-07-10', incomplete: '2026-07-09', asked: [], searches: [
    { query: 'acme8', impressions: (day) => late(day) ? 400 : 200, rate: 0.3, position: 1 }, { query: 'acme8 shoes', impressions: () => 100, rate: 0.02, position: 1 },
    { query: 'cricket shoes', impressions: () => 60, rate: 0, position: 12, pages: ['https://example.com/a', 'https://example.com/b'] }, { query: 'trail shoes', impressions: (day) => late(day) ? 0 : 40, rate: 0.01, position: 20 },
    { query: 'acme8 fake', impressions: (day) => late(day) ? 10 : 0, rate: 0.1, position: 2 } ] };
  const send = fakeGoogle(site);
  assert.deepEqual(await readableProperties(account, send), [property]);
  const now = new Date('2026-07-10T20:00:00Z');
  await db.insert(searchProperties).values({ projectId: project.id, property, account, brandTerms: ['acme8'] });
  await assert.rejects(async () => { await db.insert(searchProperties).values({ projectId: other.id, property, account }); }, 'one property, one brand');
  const load = async () => (await report.propertyOf(project.id))!;
  assert.equal(isDue(await load(), now), true);

  // Google stops it after a few days. What was read stays, and the next turn goes on from there.
  site.limitAfter = 14;
  assert.match((await collectProperty(await load(), { now, send })).issue!, /Too much load/);
  const half = await load();
  assert.ok(Object.keys(half.days).length > 0 && Object.keys(half.days).length < 40);
  assert.match(half.issue!, /^limit/);
  assert.equal(isDue(half, now), false);
  assert.equal(isDue(half, new Date(now.getTime() + 61 * 60_000)), true);
  site.limitAfter = undefined;
  assert.deepEqual(await collectProperty(half, { now, send }), { read: 40 - Object.values(half.days).filter((state) => state === 'final').length, waiting: 0, issue: null });
  const done = await load();
  assert.deepEqual([done.firstDay, done.finalDay, done.issue, Object.keys(done.days).length, isDue(done, now)], ['2026-06-01', '2026-07-08', null, 40, false]);

  // Only the days that may still change are read again, and nothing is counted twice.
  site.asked.length = 0;
  assert.equal((await collectProperty(done, { now, send })).read, 2);
  assert.equal((await db.select().from(searchTermDays).where(eq(searchTermDays.day, '2026-07-09'))).length, 4);

  // The period asked for runs to the 10th; the report stops at the last complete day and compares equal lengths.
  const window = report.windowOf(done, { start: '2026-06-20', end: '2026-07-10' })!;
  assert.deepEqual(window, { start: '2026-06-20', end: '2026-07-08', days: 19, previousStart: '2026-06-01', previousEnd: '2026-06-19', compared: true, preliminary: false, unread: 0 });
  assert.equal(report.windowOf(done, { start: '2026-07-10', end: '2026-07-10' })!.preliminary, true);
  assert.equal(report.windowOf(done, { start: '2026-07-11', end: '2026-07-11' }), null);
  assert.equal(report.windowOf(done, { start: '2026-06-10', end: '2026-07-08' })!.compared, false);

  const rows = await report.queryRows(project.id, window);
  const [total] = await report.split(project.id, 'total', window);
  assert.equal(total.now.impressions, 19 * 570);
  assert.equal(report.add(rows.map(({ now: figures }) => figures)).impressions, total.now.impressions);
  assert.deepEqual((await report.split(project.id, 'device', window)).map(({ key, now: { impressions } }) => [key, impressions]), [['mobile', 19 * 427.5], ['desktop', 19 * 142.5]]);
  assert.deepEqual(await report.split(project.id, 'brand', window), [], 'Google refused its own split, and the rest was still read');
  const brand = rows.find(({ query }) => query === 'acme8')!;
  assert.deepEqual([brand.now.impressions, brand.before.impressions, brand.now.position], [7600, 3800, 1]);
  const pages = await report.pairs(project.id, window);
  const found = report.findRows(rows, window, pages);
  const names = (find: keyof typeof found) => found[find].map(({ query }) => query);
  assert.deepEqual([names('rising'), names('fresh'), names('falling'), names('clicks'), names('near'), names('overlap'), names('complaints')],
    [['acme8'], ['acme8 fake'], ['trail shoes'], ['acme8 shoes'], ['cricket shoes'], ['cricket shoes'], ['acme8 fake']]);
  const notes = insights(rows, window, await report.dailyQueries(project.id, window.previousStart, window.end), pages).map(({ name }) => name);
  assert.deepEqual(notes, ['Brand momentum', 'Reputation risk', 'Seen but not clicked', 'Close to the top', 'Pages competing']);
  assert.deepEqual([names('weaker'), names('quieter')], [[], []], 'a search that vanished has no ranking to blame');

  // New words sort what is already saved.
  await db.update(searchProperties).set({ excludeTerms: ['trail'] }).where(eq(searchProperties.projectId, project.id));
  assert.equal(await reclassify(await load()), 1);
  assert.equal((await db.select().from(searchTerms).where(eq(searchTerms.query, 'trail shoes')))[0].kind, 'unrelated');
  assert.equal(await report.propertyOf(other.id), null, 'a brand without a property stays a placeholder');
  assert.ok((await db.select().from(searchDays)).length);
});

test('tens of thousands of searches are sorted into findings without holding up the server', async () => {
  const report = await import('@/lib/search-console/report');
  const figures = { clicks: 1, impressions: 100, position: 1 };
  const rows = Array.from({ length: 80_000 }, (_, id) => ({ id, query: `search ${id}`, kind: 'other' as const, segment: 'other' as never, intent: 'other' as never, product: null, now: figures, before: figures }));
  const window = { start: '2026-06-20', end: '2026-07-08', days: 19, previousStart: '2026-06-01', previousEnd: '2026-06-19', compared: true, preliminary: false, unread: 0 };
  const from = performance.now();
  assert.equal(report.findRows(rows, window).rising.length, 0);
  // Copying the list for every row took over ten seconds.
  assert.ok(performance.now() - from < 3_000);
});
