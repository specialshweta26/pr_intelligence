import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { eq, sql } from 'drizzle-orm';
import { availableIn, classifyChannel, classifyMarket, cleanRules, DEFAULT_RULES, placedOf, rulesVersion, segmentOf, SEGMENTS, withAi, type GeoStatus, type Segment } from '../lib/youtube/geography';
import { DEFAULT_SETTINGS } from '../lib/youtube/settings';
import { addDays, dayStart, istDay } from '../lib/youtube/windows';

const dir = mkdtempSync(join(tmpdir(), 'agilitas-geography-'));
before(() => { process.env.PGLITE_DIR = dir; delete process.env.DATABASE_URL; delete process.env.DEMO_MODE; process.env.YOUTUBE_API_KEY = 'test-key'; });
after(() => rmSync(dir, { recursive: true, force: true }));
const rules = DEFAULT_RULES;
const market = (title: string, more: Partial<Parameters<typeof classifyMarket>[0]> = {}, brands: string[] = []) => classifyMarket({ title, ...more }, rules, brands);

// ---- rules ----

test('a channel is placed by its own statement first, then by its page, never by a name', () => {
  assert.equal(classifyChannel({ title: 'Runner', country: 'IN' }, rules).status, 'INDIA_DECLARED');
  assert.equal(classifyChannel({ title: 'Runner', country: 'US' }, rules).status, 'INTERNATIONAL_DECLARED');
  assert.equal(classifyChannel({ title: 'Runner', description: 'Trail running from Pune' }, rules).status, 'INDIA_LIKELY');
  // Indian-sounding and Western names say nothing.
  for (const title of ['Rahul Sharma', 'Priya Patel Vlogs', 'John Smith', 'Mohammed Khan']) assert.equal(classifyChannel({ title }, rules).status, 'UNKNOWN', title);
  // A declared country that its own page plainly contradicts is not trusted blindly.
  const doubted = classifyChannel({ title: 'Shoes', country: 'US', description: 'Mumbai. Call +91 98765 43210' }, rules);
  assert.equal(doubted.status, 'CONFLICTING_EVIDENCE');
  assert.equal(doubted.country, null);
});

test('content is placed by what it says, and one weak sign is never enough', () => {
  assert.equal(market('HOKA Clifton price in India').status, 'INDIA_LIKELY');
  assert.equal(market('Best shoes under ₹5,000', { description: 'Buy on Myntra' }).status, 'INDIA_LIKELY');
  assert.equal(market('Bondi 9 review', { description: 'On sale in London for £120' }).country, 'GB');
  assert.equal(market('Bondi 9 review').status, 'UNKNOWN');
  assert.equal(market('जूते', { audioLanguage: 'hi' }).status, 'UNKNOWN');
  assert.equal(market('New shoes', {}, ['one8']).status, 'UNKNOWN');
  assert.equal(market('#india #pakistan shoes').status, 'CONFLICTING_EVIDENCE');
  // Fixtures and shoe models are not markets.
  assert.equal(market('India vs Australia highlights').status, 'UNKNOWN');
  assert.equal(market('Metaspeed Sky Tokyo review').status, 'UNKNOWN');
  assert.equal(market('Running in Indianapolis').status, 'UNKNOWN');
  assert.equal(market('Pairs 5 000').status, 'UNKNOWN');
});

test('every pair of answers gives one segment, and the filter value agrees with it', () => {
  const side = (status: GeoStatus) => ({ status, country: status.startsWith('INDIA') ? 'IN' : status.startsWith('INTER') ? 'US' : null });
  const all: GeoStatus[] = ['INDIA_DECLARED', 'INDIA_LIKELY', 'INTERNATIONAL_DECLARED', 'INTERNATIONAL_LIKELY', 'UNKNOWN', 'CONFLICTING_EVIDENCE'];
  const expected = (segment: Segment) => ({ declared: 'in', inferred: 'in', targeting: 'in', aimed: 'in', international: 'us', conflict: 'conflict', unknown: 'unknown' })[segment];
  for (const creator of all) for (const content of all) {
    const segment = segmentOf(side(creator), side(content));
    assert.ok(segment in SEGMENTS);
    assert.equal(placedOf(segment, side(creator), side(content)).split(':')[0], expected(segment), `${creator} ${content}`);
  }
  assert.equal(segmentOf(side('INTERNATIONAL_DECLARED'), side('INDIA_LIKELY')), 'targeting');
  assert.equal(segmentOf(side('UNKNOWN'), side('INDIA_LIKELY')), 'aimed');
  assert.equal(segmentOf(side('INDIA_DECLARED'), { status: 'INTERNATIONAL_DECLARED', country: null, manual: true }), 'international');
});

test('availability is its own fact and unknown until YouTube was asked', () => {
  const at = new Date();
  assert.equal(availableIn('IN', { regionAllowed: null, regionBlocked: null, statusReadAt: null }), null);
  assert.equal(availableIn('IN', { regionAllowed: null, regionBlocked: null, statusReadAt: at }), true);
  assert.equal(availableIn('IN', { regionAllowed: null, regionBlocked: ['IN'], statusReadAt: at }), false);
  assert.equal(availableIn('IN', { regionAllowed: ['US'], regionBlocked: null, statusReadAt: at }), false);
});

test('an AI answer needs real quotes, stays below certainty and never overrides the rules', async () => {
  const { readAiAnswers } = await import('../lib/youtube/enrich');
  const read = (row: object) => readAiAnswers(`Sure: ${JSON.stringify([{ id: 'v', ...row }])}`, [{ videoId: 'v', text: 'Best kicks for desi runners', textHash: 'h' }], 'm', new Date()).get('v')!;
  assert.equal(read({ country: 'IN', score: 0.99, quotes: ['Mumbai'] }).country, null);
  assert.equal(read({ country: 'IN', score: 0.99, quotes: [] }).country, null);
  const good = read({ country: 'IN', score: 0.99, quotes: ['desi runners'] });
  const open = market('Best kicks for desi runners');
  assert.deepEqual([withAi(open, good, 'h').status, withAi(open, good, 'h').score, withAi(open, good, 'h').method], ['INDIA_LIKELY', 0.75, 'hybrid']);
  assert.equal(withAi(open, good, 'changed text').status, 'UNKNOWN');
  const decided = market('Bondi review', { description: 'London, £120' });
  assert.equal(withAi(decided, good, 'h'), decided);
  assert.equal(readAiAnswers('not json', [{ videoId: 'v', text: '', textHash: 'h' }], 'm', new Date()).size, 0);
});

test('saved rules are cleaned, and only what decides a result changes the version', () => {
  const odd = cleanRules({ likely: 9, countries: [{ code: 'bad' }, { code: 'US', places: ['Ohio'] }], weights: { launch: 'x' } });
  assert.equal(odd.likely, DEFAULT_RULES.likely);
  assert.deepEqual(odd.countries.map(({ code }) => code), ['IN', 'US']);
  assert.equal(rulesVersion(cleanRules({})), rulesVersion(DEFAULT_RULES));
  assert.equal(rulesVersion(cleanRules({ ignoredTopics: ['x'], ai: true })), rulesVersion(DEFAULT_RULES));
  assert.notEqual(rulesVersion(cleanRules({ likely: 0.6 })), rulesVersion(DEFAULT_RULES));
});

// ---- engine, with a stand-in for YouTube ----

type Fake = { id: string; title: string; channel: string; description?: string; at?: Date };
const fake = { videos: [] as Fake[], channels: {} as Record<string, { country?: string; description?: string }>, calls: [] as URL[], down: false };
const yesterday = () => dayStart(addDays(istDay(new Date()), -1)).getTime() + 3_600_000;
async function transport(address: string) {
  const url = new URL(address), q = url.searchParams;
  fake.calls.push(url);
  if (fake.down && url.pathname.endsWith('/channels')) return { status: 500, json: async () => ({ error: { message: 'down', errors: [{ reason: 'backendError' }] } }) };
  const ids = q.get('id')?.split(',') ?? [];
  const body = url.pathname.endsWith('/search') ? { items: fake.videos.filter(({ at }) => (at?.getTime() ?? yesterday()) >= Date.parse(q.get('publishedAfter')!) && (at?.getTime() ?? yesterday()) < Date.parse(q.get('publishedBefore')!)).map(({ id }) => ({ id: { videoId: id } })) }
    : url.pathname.endsWith('/videos') ? { items: fake.videos.filter(({ id }) => ids.includes(id)).map((v) => ({ id: v.id, status: { privacyStatus: 'public' }, snippet: { title: v.title, description: v.description ?? '', channelId: v.channel, channelTitle: v.channel, publishedAt: (v.at ?? new Date(yesterday())).toISOString() }, contentDetails: { duration: 'PT2M', regionRestriction: v.id === 'blocked0001' ? { blocked: ['IN'] } : undefined }, statistics: { viewCount: '10' } })) }
      : { items: ids.filter((id) => fake.channels[id]).map((id) => ({ id, snippet: { title: id, ...fake.channels[id] } })) };
  return { status: 200, json: async () => body };
}
async function setup(name: string, brand: object = {}) {
  const { getDb } = await import('../lib/db');
  const schema = await import('../lib/db/schema');
  const api = await import('../lib/youtube/api');
  const jobs = await import('../lib/youtube/jobs');
  const enrich = await import('../lib/youtube/enrich');
  const { saveYoutubeSettings } = await import('../lib/youtube/settings');
  const db = await getDb();
  api.setYoutubeTransport(transport);
  api.retryDelays.splice(0, 3, 0, 0, 0);
  Object.assign(fake, { videos: [], channels: {}, calls: [], down: false });
  for (const table of [schema.youtubeBrandSettings, schema.youtubeCollectionJobs, schema.youtubeVideos, schema.youtubeChannels, schema.youtubeChannelGeography, schema.youtubeQuotaLedger, schema.youtubeQuotaUsage]) await db.delete(table);
  await saveYoutubeSettings({ ...DEFAULT_SETTINGS, enabled: true, schedule: [], searchesPerDay: 1000, reservedSearches: 0 });
  const [project] = await db.insert(schema.projects).values({ name, marketMode: 'home', mode: 'listening' }).returning();
  await db.insert(schema.youtubeBrandSettings).values({ projectId: project.id, active: true, comments: false, ...brand });
  await db.insert(schema.youtubeKeywordGroups).values({ projectId: project.id, name: 'Brand', terms: ['one8'] });
  return { db, schema, jobs, enrich, project };
}
const FIVE = () => {
  fake.videos = [{ id: 'declared001', title: 'one8 shoes', channel: 'UCindia00001' }, { id: 'targeting01', title: 'one8 price in India', channel: 'UCusa0000001' }, { id: 'abroad00001', title: 'one8 shoes', channel: 'UCusa0000001' },
    { id: 'unknown0001', title: 'one8 shoes', channel: 'UCnone000001' }, { id: 'conflict001', title: 'one8 india pakistan', channel: 'UCnone000001' }, { id: 'aimed000001', title: 'one8 launch in India', channel: 'UCnone000001' }];
  fake.channels = { UCindia00001: { country: 'IN' }, UCusa0000001: { country: 'US' }, UCnone000001: {} };
};

test('each target country and the worldwide search are windows of their own', async () => {
  const { db, schema, jobs, project } = await setup('Regions', { targetCountries: ['IN', 'AE'], worldwide: 'backfill' });
  const guess = await jobs.estimateBackfill(project.id, 2);
  assert.equal(guess.searches, 6);
  assert.equal((await jobs.startBackfill(project.id, 2)).windows, 6);
  assert.equal((await jobs.startBackfill(project.id, 2)).windows, 0);
  await jobs.youtubeTick();
  const searches = fake.calls.filter(({ pathname }) => pathname.endsWith('/search')).map(({ searchParams }) => searchParams.get('regionCode'));
  assert.deepEqual(searches.toSorted(), ['AE', 'AE', 'IN', 'IN', null, null].toSorted());
  assert.equal((await jobs.estimateBackfill(project.id, 2)).searches, 0);
  const { coverage } = await import('../lib/youtube/report');
  const day = addDays(istDay(new Date()), -1);
  assert.equal((await coverage([project.id], [day], DEFAULT_SETTINGS.termsPerSearch)).get(project.id)!.get(day), 'done');
  // A country added later leaves the day unfinished, and only that country is searched.
  await db.update(schema.youtubeBrandSettings).set({ targetCountries: ['IN', 'AE', 'SG'] });
  assert.notEqual((await coverage([project.id], [day], DEFAULT_SETTINGS.termsPerSearch)).get(project.id)!.get(day), 'done');
  assert.equal((await jobs.startBackfill(project.id, 2)).windows, 2);
});

test('collection ends with channels read in batches, geography stored, and the calls in the ledger', async () => {
  const { db, schema, jobs, enrich, project } = await setup('Pipeline');
  FIVE();
  fake.videos.push({ id: 'blocked0001', title: 'one8 shoes', channel: 'UCindia00001' });
  await jobs.startBackfill(project.id, 1);
  await jobs.youtubeTick();
  await jobs.youtubeTick();
  const geo = new Map((await db.select().from(schema.youtubeVideoGeography)).map((row) => [row.videoId, row]));
  assert.deepEqual(Object.fromEntries([...geo].map(([id, { segment }]) => [id, segment])), { declared001: 'declared', blocked0001: 'declared', targeting01: 'targeting', abroad00001: 'international', unknown0001: 'unknown', conflict001: 'conflict', aimed000001: 'aimed' });
  assert.ok(geo.get('targeting01')!.evidence.length && geo.get('targeting01')!.explanation && geo.get('targeting01')!.version);
  const [blocked] = await db.select().from(schema.youtubeVideos).where(eq(schema.youtubeVideos.videoId, 'blocked0001'));
  assert.equal(availableIn('IN', blocked), false);
  assert.equal(fake.calls.filter(({ pathname }) => pathname.endsWith('/channels')).length, 1);
  assert.equal(await enrich.channelsWaiting(), 0);
  assert.equal(await enrich.classificationWaiting(), 0);
  assert.deepEqual(await enrich.classify(), { channels: 0, videos: 0 });
  const { quotaBreakdown } = await import('../lib/youtube/geo-report');
  const spent = await quotaBreakdown();
  assert.equal(spent.endpoints.reduce((all, { calls }) => all + calls, 0), fake.calls.length);
  assert.equal(spent.words[0].label, 'one8');
});

test('channel details failing does not stop collection, and is tried again', async () => {
  const { db, schema, jobs, enrich, project } = await setup('Outage');
  FIVE();
  await jobs.startBackfill(project.id, 1);
  await jobs.youtubeTick();
  fake.down = true;
  await db.update(schema.youtubeChannels).set({ detailsReadAt: null });
  await jobs.startBackfill(project.id, 2);
  await jobs.youtubeTick();
  assert.ok((await db.select().from(schema.youtubeCollectionWindows)).every(({ status }) => status === 'done'));
  assert.ok(await enrich.channelsWaiting() > 0);
  fake.down = false;
  await jobs.youtubeTick();
  assert.equal(await enrich.channelsWaiting(), 0);
});

test('a correction by hand survives new rules, moves the filter, and can be undone', async () => {
  const { db, schema, jobs, enrich, project } = await setup('By hand');
  FIVE();
  await jobs.startBackfill(project.id, 1);
  await jobs.youtubeTick();
  await jobs.youtubeTick();
  const segment = async (id: string) => (await db.select().from(schema.youtubeVideoGeography).where(eq(schema.youtubeVideoGeography.videoId, id)))[0];
  const changed = await enrich.correctVideoMarket('unknown0001', 'IN', 'Asha');
  assert.match(enrich.correction('unknown0001', changed!), /^unknown0001: Unknown → India, declared \(IN\), by hand$/);
  assert.equal((await segment('unknown0001')).placed, 'in:manual');
  await enrich.correctChannelCountry('UCnone000001', 'GB', 'Asha');
  assert.equal((await segment('aimed000001')).segment, 'targeting');
  await enrich.saveGeoRules(cleanRules({ likely: 0.62 }));
  assert.ok((await enrich.classify()).videos > 0);
  assert.equal((await segment('unknown0001')).manual, true);
  assert.equal((await segment('unknown0001')).segment, 'targeting');
  assert.equal((await db.select().from(schema.youtubeChannelGeography).where(eq(schema.youtubeChannelGeography.channelId, 'UCnone000001')))[0].country, 'GB');
  await enrich.saveGeoRules(cleanRules({}));
  await enrich.correctVideoMarket('unknown0001', undefined, 'Asha');
  await enrich.correctChannelCountry('UCnone000001', undefined, 'Asha');
  assert.equal((await segment('unknown0001')).segment, 'unknown');
  assert.equal((await segment('aimed000001')).segment, 'aimed');
});

test('every geography choice counts the same on the YouTube page and on the other pages', async () => {
  const { db, schema, jobs, project } = await setup('Filters');
  FIVE();
  await jobs.startBackfill(project.id, 1);
  await jobs.youtubeTick();
  await jobs.youtubeTick();
  await db.insert(schema.mentions).values([{ projectId: project.id, source: 'googlenews', kind: 'article', externalId: 'n1', url: 'https://x.test/1', title: 'one8 opens a store - The Times of India', community: 'The Times of India', content: '', publishedAt: new Date(yesterday()) },
    { projectId: project.id, source: 'googlenews', kind: 'article', externalId: 'n2', url: 'https://x.test/2', title: 'New one8 pair - Local Paper', community: 'Local Paper', content: '', publishedAt: new Date(yesterday()) }]);
  const { videoList } = await import('../lib/youtube/report');
  const { projectCoverage } = await import('../lib/one8-coverage');
  const { agilitasMentionWhere } = await import('../lib/agilitas-scope-server');
  const { intelligenceScope } = await import('../lib/intelligence-scope');
  const { and } = await import('drizzle-orm');
  const expected: Record<string, [number, number]> = { all: [6, 2], in: [3, 2], declared: [1, 1], inferred: [0, 0], targeting: [1, 0], aimed: [1, 1], other: [1, 0], unknown: [1, 0], conflict: [1, 0] };
  for (const [choice, [videos, news]] of Object.entries(expected)) {
    const list = await videoList(project.id, { from: new Date(0), to: new Date(), by: 'published', market: choice }, 0);
    assert.equal(list.total, videos, `YouTube ${choice}`);
    const [covered] = await db.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(schema.mentions).where(projectCoverage(project, choice).where);
    assert.equal(covered.n, videos + news, `coverage ${choice}`);
    const [scoped] = await db.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(schema.mentions).where(and(eq(schema.mentions.projectId, project.id), agilitasMentionWhere(intelligenceScope({ market: choice, period: '7d' }))));
    assert.equal(scoped.n, videos + news, `scope ${choice}`);
  }
  // Without a choice an Indian brand opens on India, on both kinds of page.
  const [open] = await db.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(schema.mentions).where(and(eq(schema.mentions.projectId, project.id), agilitasMentionWhere(intelligenceScope({ period: '7d' }))));
  assert.equal(open.n, 5);
});

test('the geography page adds up, and keeps totals of views off until YouTube approved them', async () => {
  const { jobs, project } = await setup('Report');
  FIVE();
  await jobs.startBackfill(project.id, 1);
  await jobs.youtubeTick();
  await jobs.youtubeTick();
  const { geography, topBySegment, creatorProfile } = await import('../lib/youtube/geo-report');
  const span = { from: new Date(yesterday() - 86_400_000), to: new Date() };
  const report = await geography(project.id, { ...span, by: 'published' }, { from: new Date(0), to: span.from }, false, ['one8']);
  assert.equal(report.total, 6);
  assert.equal(Object.values(report.segments).reduce((all, n) => all + n, 0), 6);
  assert.equal(report.days.reduce((all, { n }) => all + n, 0), 6);
  assert.equal(report.creators, 3);
  assert.deepEqual([report.totals, report.tones], [null, null]);
  assert.equal((await geography(project.id, { ...span, by: 'published' }, { from: new Date(0), to: span.from }, true, ['one8'])).totals!.views, 60);
  assert.equal((await topBySegment(project.id, { ...span, by: 'published' })).length, 6);
  assert.equal((await creatorProfile('UCusa0000001', [project.id]))!.brands[0].n, 2);
  assert.equal((await creatorProfile('UCusa0000001', []))!.brands.length, 0);
});
