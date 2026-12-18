import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { eq, sql } from 'drizzle-orm';
import { historyDay, periodChange } from '../lib/metric-history';
import { outletEntry, readVisits } from '../lib/outlets';

const dir = mkdtempSync(join(tmpdir(), 'agilitas-foundations-'));
before(() => { process.env.PGLITE_DIR = dir; delete process.env.DATABASE_URL; delete process.env.DEMO_MODE; });
after(() => rmSync(dir, { recursive: true, force: true }));

test('a reading belongs to the IST day it was taken', () => {
  assert.equal(historyDay(new Date('2026-12-14T18:29:00Z')), '2026-12-14');
  assert.equal(historyDay(new Date('2026-12-14T18:31:00Z')), '2026-12-15');
});

test('growth starts from the last reading before the period and needs two different days', () => {
  const readings = [{ day: '2026-12-01', value: 100 }, { day: '2026-12-08', value: 130 }, { day: '2026-12-12', value: 120 }];
  assert.deepEqual(periodChange(readings, '2026-12-05', '2026-12-10'), { delta: 30, from: '2026-12-01', to: '2026-12-08' });
  assert.deepEqual(periodChange(readings, '2026-11-01', '2026-12-31'), { delta: 20, from: '2026-12-01', to: '2026-12-12' });
  assert.equal(periodChange(readings, '2026-12-13', '2026-12-14'), null);
  assert.equal(periodChange(readings.slice(0, 1), '2026-12-01', '2026-12-14'), null);
});

test('an outlet audience needs a whole number and a named source', () => {
  const unmeasured = { pagesPerVisit: null, indiaShare: null, bounceRate: null, visitDuration: null, uniqueVisitors: null, domain: null };
  const row = { name: 'Mint', tier: '1', category: 'Business', audience: '12,50,000', audienceSource: 'Media kit 2026' };
  assert.deepEqual(outletEntry(row), { name: 'Mint', tier: 1, category: 'Business', audience: 1_250_000, audienceSource: 'Media kit 2026', ...unmeasured });
  assert.ok('error' in outletEntry({ ...row, audienceSource: ' ' }));
  assert.ok('error' in outletEntry({ ...row, audience: '1.2m' }));
  assert.ok('error' in outletEntry({ ...row, tier: '4' }));
  assert.deepEqual(outletEntry({ ...row, tier: '', category: 'x', audience: '' }), { name: 'Mint', tier: null, category: null, audience: null, audienceSource: null, ...unmeasured });
  assert.deepEqual(outletEntry({ ...row, pagesPerVisit: '2.034', indiaShare: '81.26%', bounceRate: '53.57%', visitDuration: '00:04:12', uniqueVisitors: '11.2M' }),
    { name: 'Mint', tier: 1, category: 'Business', audience: 1_250_000, audienceSource: 'Media kit 2026', pagesPerVisit: 2.03, indiaShare: 81.3, bounceRate: 53.57, visitDuration: 252, uniqueVisitors: 11_200_000, domain: null });
  for (const wrong of [{ pagesPerVisit: '0.5' }, { indiaShare: '120' }, { bounceRate: '140' }, { visitDuration: 'long' }, { uniqueVisitors: 'many' }, { audience: '', audienceSource: '', bounceRate: '50' }]) assert.ok('error' in outletEntry({ ...row, ...wrong }), JSON.stringify(wrong));
});

test('visits are read as measurement sites print them', () => {
  assert.deepEqual(['88.5M', '726.1K', '7,26,100', '1.1 m', '565'].map(readVisits), [88_500_000, 726_100, 726_100, 1_100_000, 565]);
  assert.deepEqual(['', '0', 'abc', '5X', '-3', '3B'].map(readVisits), [null, null, null, null, null, null]);
});

test('history keeps the newest reading of a day and skips metrics that were not returned', async () => {
  const { getDb } = await import('../lib/db');
  const { metricHistory, projects } = await import('../lib/db/schema');
  const { followerHistory, recordMetrics } = await import('../lib/metric-history');
  const db = await getDb();
  const [project] = await db.insert(projects).values({ name: 'History test' }).returning();
  const save = (followers: number | null, at: string) => recordMetrics(project.id, 'facebook',
    [{ entity: 'account', key: 'facebook:1', metrics: { followers, likes: undefined } }], new Date(at));
  await save(3_000_000_001, '2026-12-14T06:00:00Z');
  await save(10, '2026-12-14T05:00:00Z');
  assert.equal(await save(null, '2026-12-15T05:00:00Z'), 0);
  await save(3_000_000_005, '2026-12-15T06:00:00Z');
  assert.equal((await db.select().from(metricHistory).where(eq(metricHistory.projectId, project.id))).length, 2);
  assert.deepEqual((await followerHistory(project.id, ['facebook:1'], '2026-12-31')).get('facebook:1'),
    [{ day: '2026-12-14', value: 3_000_000_001 }, { day: '2026-12-15', value: 3_000_000_005 }]);
});

test('post counters are stored only when they change and leave with the post', async () => {
  const { getDb } = await import('../lib/db');
  const { mentions, metricHistory, projects } = await import('../lib/db/schema');
  const { recordMentionMetrics } = await import('../lib/metric-history');
  const db = await getDb();
  const [project] = await db.insert(projects).values({ name: 'Post history test' }).returning();
  const now = new Date();
  const later = (days: number) => new Date(now.getTime() + days * 86_400_000);
  const [post] = await db.insert(mentions).values({ projectId: project.id, kind: 'post', source: 'reddit', externalId: 'p', content: 'Post',
    publishedAt: now, engagement: { likes: 5, comments: 1 } }).returning();
  await db.insert(mentions).values({ projectId: project.id, kind: 'article', source: 'rss', externalId: 'a', content: 'Article', publishedAt: now, engagement: { likes: 9 } });
  const rows = () => db.select().from(metricHistory).where(eq(metricHistory.projectId, project.id));
  await recordMentionMetrics(project.id, now);
  await recordMentionMetrics(project.id, later(1));
  assert.deepEqual((await rows()).map(({ metric, value }) => [metric, value]).sort(), [['comments', 1], ['likes', 5]]);
  await db.update(mentions).set({ engagement: { likes: 8, comments: 1 } }).where(eq(mentions.id, post.id));
  await recordMentionMetrics(project.id, later(2));
  assert.equal((await rows()).length, 3);
  await db.delete(mentions).where(eq(mentions.id, post.id));
  await recordMentionMetrics(project.id, later(3));
  assert.equal((await rows()).length, 0);
});

test('the brand itself is always one of the five search terms', async () => {
  const { getDb } = await import('../lib/db');
  const { benchmarkEntities, projects } = await import('../lib/db/schema');
  const { searchInterestData } = await import('../lib/search-interest');
  const db = await getDb();
  const [project] = await db.insert(projects).values({ name: 'Search test' }).returning();
  await db.insert(benchmarkEntities).values([...['A', 'B', 'C', 'D', 'E'].map((name) => ({ projectId: project.id, name, keywords: [name] })),
    { projectId: project.id, name: 'Own', keywords: ['Own'], isOwnBrand: 1 }]);
  assert.deepEqual((await searchInterestData(project.id)).map(({ name }) => name), ['Own', 'A', 'B', 'C', 'D']);
});

test('coverage counts by outlet tier, and spelling variants of an outlet count together', async () => {
  const { getDb } = await import('../lib/db');
  const { mentions, outlets, projects } = await import('../lib/db/schema');
  const { prIntelligence } = await import('../lib/pr-intelligence');
  const db = await getDb();
  const [project] = await db.insert(projects).values({ name: 'Tierbrand' }).returning();
  const article = (id: string, community: string, title: string) => ({ projectId: project.id, kind: 'article' as const, source: 'rss', externalId: id,
    title, content: title, community, url: `https://${id}.example/story`, publishedAt: new Date(Date.now() - 86_400_000) });
  await db.insert(mentions).values([article('a', 'Mint', 'Tierbrand opens a flagship store in Mumbai'), article('b', 'MINT', 'Analysts review quarterly results of Tierbrand'),
    article('c', 'Small Blog', 'Hands on with running shoes by Tierbrand')]);
  await db.insert(outlets).values({ key: 'mint', name: 'Mint', tier: 1, audience: 500, audienceSource: 'Media kit' });
  const report = await prIntelligence(project, 7);
  assert.deepEqual(report.tiers.map(({ tier, count }) => [tier, count]), [[1, 2], [2, 0], [3, 0], ['none', 1]]);
  assert.equal(report.ids['publication:mint'].length, 2);
  assert.deepEqual(report.outletAudience, { outlets: 1, of: 2, sum: 500 });
});

test('team events always reach the chart, extracted ones only when they are notable', async () => {
  const { getDb } = await import('../lib/db');
  const { projects, timelineEvents } = await import('../lib/db/schema');
  const { chartEvents } = await import('../lib/calendar');
  const db = await getDb();
  const [project] = await db.insert(projects).values({ name: 'Event test' }).returning();
  await db.insert(timelineEvents).values([
    { projectId: project.id, eventDate: '2026-12-10', title: 'Minor story', importance: 1 },
    { projectId: project.id, eventDate: '2026-12-11', title: 'Big story', importance: 3 },
    { projectId: project.id, eventDate: '2026-12-09', title: 'Store launch', importance: 1, kind: 'launch' },
    { projectId: project.id, eventDate: '2026-11-01', title: 'Earlier', importance: 3, kind: 'pr' },
  ]);
  const events = await chartEvents(project.id, { start: '2026-12-01', end: '2026-12-15' }, ({ evidenceFrom }) => evidenceFrom, 'one8');
  assert.deepEqual(events.map(({ title, label, href }) => [title, label, href]), [
    ['one8: Store launch', 'Launch', '2026-12-08T18:30:00.000Z'], ['one8: Big story', 'From the news', '2026-12-10T18:30:00.000Z']]);
});

test('a post with a one8-only hashtag counts without the word one8, in JavaScript and in SQL', async () => {
  const { getDb } = await import('../lib/db');
  const { mentions, projects } = await import('../lib/db/schema');
  const { loadProjectCoverage } = await import('../lib/one8-coverage');
  const { compilePlan, queriesMatching } = await import('../lib/query-plan');
  const queryPlan = { version: 1 as const, brief: '', updatedAt: '2026-12-15T00:00:00Z', origin: 'manual' as const,
    concepts: [{ id: 'one8', label: 'one8', role: 'subject' as const, terms: ['one8'] }, { id: 'kohli', label: 'Kohli', role: 'context' as const, terms: ['Kohli'] }],
    queries: [{ id: 'one8-core', name: 'Core', kind: 'core' as const, all: ['one8'], none: [], enabled: true },
      { id: 'kohli', name: 'Kohli', kind: 'context' as const, all: ['one8', 'kohli'], none: [], enabled: true }] };
  const cases: [string, string[]][] = [
    ['New pair #SeamXVIII', ['one8-core']], ['Race day #one8world with Kohli', ['one8-core', 'kohli']], ['Plain one8 post', ['one8-core']],
    ['King #ViratKohli #Sneakers', []], ['The seam18 of my jacket', []], ['Sale #one8worldcup', []], ['#one8world dinner at one8 Commune', []],
  ];
  const db = await getDb();
  const [project] = await db.insert(projects).values({ name: 'Hashtag test', queryPlan }).returning();
  await db.insert(mentions).values(cases.map(([content], index) => ({ projectId: project.id, kind: 'post' as const, source: 'instagram', externalId: `tag-${index}`,
    content, publishedAt: new Date() })));
  for (const [text, expected] of cases) assert.deepEqual(queriesMatching(compilePlan(queryPlan), text), expected, text);
  const kept = await db.select({ content: mentions.content }).from(mentions).where((await loadProjectCoverage(project.id)).where).orderBy(mentions.id);
  assert.deepEqual(kept.map(({ content }) => content), cases.filter(([, ids]) => ids.length).map(([content]) => content));
});

test('articles count as the listed outlet of their website, whatever name their feed gives', async () => {
  const { outletMatcher, readDomain } = await import('../lib/outlet-match');
  const match = outletMatcher([{ key: 'livemint', name: 'Livemint', domain: 'livemint.com' }, { key: 'ndtv', name: 'NDTV', domain: 'ndtv.com' },
    { key: 'ndtv sports', name: 'NDTV Sports', domain: 'sports.ndtv.com' }, { key: 'the week', name: 'The Week', domain: null }]);
  assert.equal(match('https://www.livemint.com/sports/a', 'mint')?.name, 'Livemint');
  assert.equal(match('https://sports.ndtv.com/cricket/a', 'NDTVSports.com')?.name, 'NDTV Sports', 'a listed subdomain wins');
  assert.equal(match('https://profit.ndtv.com/a', 'NDTV Profit')?.name, 'NDTV', 'other subdomains belong to the site');
  assert.equal(match('https://news.google.com/rss/articles/x', 'The Week')?.name, 'The Week', 'without an address, the name decides');
  assert.equal(match(null, 'Unknown'), null);
  assert.deepEqual(['https://www.LiveMint.com/news', 'livemint.com', 'www.theweek.in/', 'not a site', 'http://x'].map(readDomain), ['livemint.com', 'livemint.com', 'theweek.in', null, null]);
});

test('a source reads from its oldest resume point among the terms, with an overlap, or catches up 90 days', async () => {
  const { sinceFor, OVERLAP_MS } = await import('../lib/source-cursors');
  const now = new Date('2026-12-18T12:00:00Z');
  const at = (iso: string) => ({ lastOkAt: new Date(iso) });
  const cursors = new Map([['youtube|hoka', at('2026-12-18T09:00:00Z')], ['youtube|speedgoat', at('2026-12-17T09:00:00Z')], ['youtube|old', at('2026-06-01T00:00:00Z')]]);
  assert.equal(sinceFor(cursors, 'youtube', ['hoka', 'speedgoat'], now).toISOString(), new Date(Date.parse('2026-12-17T09:00:00Z') - OVERLAP_MS).toISOString());
  assert.equal(sinceFor(cursors, 'youtube', ['hoka', 'never read'], now).toISOString(), '2026-09-19T12:00:00.000Z', 'a new term catches up the whole window');
  assert.equal(sinceFor(cursors, 'youtube', ['old'], now).toISOString(), '2026-09-19T12:00:00.000Z', 'never further back than 90 days');
  assert.equal(sinceFor(cursors, 'newsapi', ['hoka'], now).toISOString(), '2026-09-19T12:00:00.000Z', 'each source has its own resume point');
});

test('migrations are recorded once and a second run changes nothing', async () => {
  const { getDb } = await import('../lib/db');
  const { migrate, pendingMigrations, MIGRATIONS } = await import('../lib/db/migrate');
  const db = await getDb();
  assert.deepEqual(await pendingMigrations(db), []);
  assert.deepEqual(await migrate(db), [], 'nothing runs twice');
  const recorded = await db.execute(sql`SELECT version FROM schema_migrations ORDER BY version`);
  assert.deepEqual((recorded.rows as { version: number }[]).map((row) => Number(row.version)), MIGRATIONS.map(({ version }) => version));
});

test('LinkedIn posts are dated from their id; job ads and tracking links are left out', async () => {
  const { linkedinItemUrl, linkedinPostDate } = await import('../lib/connectors/linkedin-web');
  const post = linkedinItemUrl('https://in.linkedin.com/posts/someone_hoka-activity-7538547100000000000-abcd/?utm_source=share');
  assert.equal(post, 'https://www.linkedin.com/posts/someone_hoka-activity-7538547100000000000-abcd');
  assert.equal(linkedinPostDate(post!)?.toISOString().slice(0, 10), '2026-12-15');
  assert.equal(linkedinPostDate('https://www.linkedin.com/feed/update/urn:li:activity:7536413000000000000')?.toISOString().slice(0, 10), '2026-12-09');
  assert.equal(linkedinItemUrl('https://www.linkedin.com/jobs/view/sales-associate-hoka-at-hoka-4499808696?refId=x'), null);
  assert.equal(linkedinItemUrl('https://www.linkedin.com/in/someone'), null);
  assert.equal(linkedinPostDate('https://www.linkedin.com/pulse/brand-index-july-2026-r2u4c'), null, 'an article has no date in its address');
  const { publishedDate } = await import('../lib/connectors/util');
  assert.ok(Number.isNaN(publishedDate(undefined).getTime()), 'no date is not today');
});

test('one person pasting the same comment on several posts is kept once, with the other posts listed', async () => {
  const { getDb } = await import('../lib/db');
  const { projects, instagramAudienceItems } = await import('../lib/db/schema');
  const { saveInstagramAudienceItems } = await import('../lib/instagram-audience');
  const db = await getDb();
  const [project] = await db.insert(projects).values({ name: 'Repeats', keywords: ['x'], languages: ['en'] }).returning();
  const text = 'Not having sizes 13/14 here is an embarrassment, I will be unsubscribing from this brand.';
  const at = (minute: number) => `2026-12-18T05:${String(minute).padStart(2, '0')}:00Z`;
  const now = new Date('2026-12-18T06:00:00Z');
  await saveInstagramAudienceItems(project.id, 'acct', [
    { id: 'c1', source: 'comment', text, author: 'msarthi', timestamp: at(9), mediaId: 'm1' },
    { id: 'c2', source: 'comment', text: `${text.toUpperCase()}  `, author: 'MSarthi', timestamp: at(10), mediaId: 'm2' },
    { id: 'c3', source: 'comment', text: 'Love these shoes!', author: 'msarthi', timestamp: at(11), mediaId: 'm3' },
    { id: 'c4', source: 'comment', text, author: 'someone_else', timestamp: at(12), mediaId: 'm4' },
  ], now);
  // A later refresh brings a third copy; the copies already saved stay out.
  await saveInstagramAudienceItems(project.id, 'acct', [{ id: 'c5', source: 'comment', text, author: 'msarthi', timestamp: at(20), mediaId: 'm5' }], now);
  const rows = await db.select().from(instagramAudienceItems).where(eq(instagramAudienceItems.projectId, project.id));
  assert.equal(rows.length, 3, 'the repeated comment once, the short one, and the other person');
  const kept = rows.find((row) => row.mediaId === 'm1')!;
  assert.deepEqual((kept.details as { repeats: { mediaId: string }[] }).repeats.map(({ mediaId }) => mediaId), ['m2', 'm5']);
});

test('a source refusing every request is paused; one that answers is not', async () => {
  const { updatePauses, sourcePauses, PAUSE_MS } = await import('../lib/source-cursors');
  const now = new Date('2026-12-18T06:00:00Z');
  await updatePauses(new Map([
    ['gdelt', { ok: false, errors: ['GDELT is rate limited (HTTP 429).', 'GDELT request timed out.'] }],
    ['newsapi', { ok: false, errors: ['NewsAPI rejected the key'] }],
    ['youtube', { ok: true, errors: [] }],
  ]), now);
  const pauses = await sourcePauses(now);
  assert.deepEqual(Object.keys(pauses), ['gdelt']);
  assert.equal(Date.parse(pauses.gdelt.until), now.getTime() + PAUSE_MS);
  assert.deepEqual(await sourcePauses(new Date(now.getTime() + PAUSE_MS + 1)), {}, 'the pause ends');
});

test('shortened text never ends in half an emoji, and stored values accept any caption', async () => {
  const { truncate } = await import('../lib/connectors/util');
  const short = truncate(`${'a'.repeat(8)}🎄🔥 and more`, 10);
  assert.equal(short, `${'a'.repeat(8)}…`);
  assert.equal(short.isWellFormed(), true);
  const { setMeta, getMeta } = await import('../lib/db');
  await setMeta('caption_check', { caption: `half ${'🔥'.slice(0, 1)} emoji\u0000` });
  assert.deepEqual(await getMeta('caption_check'), { caption: 'half � emoji' });
});
