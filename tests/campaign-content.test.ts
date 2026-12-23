import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { avoided, CHANNELS, checksOf, onlyFrom, parseParts, sourcesOf } from '../lib/campaign-content';
import { compareSides } from '../lib/campaign-research';
import { against, nextTest, placementResults, type ResultRow } from '../lib/campaign-results';
import type { BrandPulseRow } from '../lib/intelligence-query';
import { rank } from '../lib/portfolio';

const dir = mkdtempSync(join(tmpdir(), 'agilitas-content-'));
before(() => { process.env.PGLITE_DIR = dir; delete process.env.DATABASE_URL; delete process.env.DEMO_MODE; });
after(() => rmSync(dir, { recursive: true, force: true }));

test('copy is held back when it is too long, empty or uses forbidden words', () => {
  const rules = { avoid: 'cure\n- best in the world', sources: ['12 stores', 'Price ₹4,999'], names: ['one8'] };
  const ad = { headline1: 'one8 shoes for ₹4999', headline2: 'In 12 stores', headline3: 'Secure checkout', description1: 'Made to run', description2: 'See the range' };
  assert.deepEqual(checksOf('search_ad', ad, rules), [], 'a brand name with a digit and known figures pass, and “secure” is not “cure”');
  assert.deepEqual(checksOf('search_ad', { ...ad, headline3: 'x'.repeat(33), description2: '' }, rules).map(({ text }) => text), ['Headline 3 is 3 characters too long.', 'Description 2 is empty.']);
  const [words, numbers] = checksOf('x', { post: 'The BEST in  the world, 50% off' }, rules);
  assert.deepEqual([words.blocks, words.text], [true, 'Uses words the brand guide forbids: best in the world.']);
  assert.deepEqual([numbers.blocks, numbers.text], [false, 'Check these figures, they are in no source or guide: 50.']);
  assert.deepEqual(checksOf('x', { post: '🏏'.repeat(280) }, rules), [], 'an emoji is one character');
  assert.deepEqual(avoided('नकली जूते', 'नकली'), ['नकली']);
  assert.ok(sourcesOf({ proof: [], audience: '', message: '', channels: '', reason: '', name: '', startDate: '2027-01-09', endDate: null }, {}).includes('9'));
});

test('an AI answer gives only the parts of its channel', () => {
  assert.deepEqual(parseParts('x', 'Sure: {"post":" Hello ","extra":"no"}'), { post: 'Hello' });
  assert.equal(parseParts('email', '{"post":"Hello"}'), null);
  assert.equal(parseParts('x', 'sorry'), null);
  for (const channel of Object.values(CHANNELS)) assert.ok(Object.keys(channel.parts).length);
});

test('sorted guidelines keep only lines in the brand’s own words', () => {
  const text = 'We sell training kit for people who play sport on weekends. Never say cheap.';
  assert.equal(onlyFrom('People who play sport on weekends\nPeople looking for reliable kit\n\ncheap', text), 'People who play sport on weekends\ncheap');
  assert.equal(onlyFrom('50% off', text), '');
});

const pulse = (label: string, kind: BrandPulseRow['kind'], positive: number, negative: number, unclassified = 0): BrandPulseRow => ({ section: 'theme', label, detail: null, kind, items: positive + negative + unclassified, previous: 0, positive, neutral: 0, mixed: 0, negative, unclassified, interactions: null });
test('research compares only sides with enough rated items, and hides comments from those who may not read them', () => {
  const themes = rank([pulse('product', 'article', 10, 0), pulse('product', 'audience', 5, 15), pulse('sport', 'post', 30, 0), pulse('sport', 'article', 2, 0), pulse('retail', 'post', 6, 0, 20), pulse('market', 'post', 90, 0)]);
  const [product, ...rest] = compareSides(themes);
  assert.deepEqual([product.theme, product.best, product.worst, product.gap, product.silent], ['product', 'article', 'audience', 150, ['post']]);
  assert.ok(rest.every(({ gap }) => gap === null) && !rest.some(({ theme }) => theme === 'market'));
  assert.equal(compareSides(themes, ['article', 'post']).find(({ theme }) => theme === 'product')!.gap, null);
});

test('targets are checked against the campaign days, and the largest miss chooses the next test', () => {
  const row = (key: ResultRow['key'], value: number | null): ResultRow => ({ key, label: '', before: { value: 1 }, during: { value }, after: null, change: null, afterChange: null });
  const rows = [row('news', 9), row('posts', 200), row('clicks', 40), row('orders', null)];
  const targets = { news: 10, posts: 100, clicks: 100, orders: 5 };
  assert.deepEqual(rows.map((entry) => against(entry, targets)?.met), [false, true, false, null]);
  assert.equal(against(row(undefined, 5), targets), null);
  assert.equal(nextTest(rows, targets)?.measure, 'Branded search clicks');
  assert.equal(nextTest(rows, { posts: 100 }), null);
});

test('a brand learns from its own earlier campaigns only, and its guide keeps one tone of voice', async () => {
  const { getDb } = await import('../lib/db');
  const { campaignContent, campaignPlans, projects } = await import('../lib/db/schema');
  const { guideOf, pastWork, saveGuide } = await import('../lib/brand-guide');
  const db = await getDb();
  const [acme, other] = await db.insert(projects).values([{ name: 'Acme', keywords: [], brandVoice: 'Plain' }, { name: 'Other', keywords: [] }]).returning();
  const [first, now, foreign] = await db.insert(campaignPlans).values([{ projectId: acme.id, name: 'First', goal: 'sales', learned: 'Reels won' }, { projectId: acme.id, name: 'Now', goal: 'sales', learned: 'Not yet' }, { projectId: other.id, name: 'Foreign', goal: 'sales', learned: 'Secret' }]).returning();
  await db.insert(campaignContent).values([{ planId: first.id, channel: 'x', parts: { post: 'Approved' }, approvedAt: new Date() }, { planId: first.id, channel: 'x', parts: { post: 'Draft' } }, { planId: foreign.id, channel: 'x', parts: { post: 'Foreign' }, approvedAt: new Date() }]);
  assert.deepEqual(await pastWork(acme.id, now.id, 'x'), { lessons: [{ campaign: 'First', learned: 'Reels won' }], approved: [{ post: 'Approved' }] });
  const guide = await guideOf(acme);
  assert.equal(guide.voice, 'Plain');
  await saveGuide(acme.id, null as never, { ...guide, avoid: 'cheap' });
  await saveGuide(acme.id, null as never, { ...guide, avoid: 'cheap\nfree' });
  assert.equal((await guideOf(acme)).avoid, 'cheap\nfree');
  assert.equal((await guideOf(other)).avoid, '');
});

test('confirmed placements are counted by Indian day, and nothing logged is not a zero', () => {
  const span = { length: 2, before: { start: '2026-12-01', end: '2026-12-02' }, during: { start: '2026-12-03', end: '2026-12-04' }, after: null, afterFrom: '2026-12-07', running: false } as never;
  const at = (publishedAt: string) => ({ publishedAt: new Date(publishedAt) });
  const row = placementResults({ pitches: [], placements: [at('2026-12-02T19:00:00Z'), at('2026-12-04T18:00:00Z'), at('2026-12-04T19:00:00Z')] }, span, '/x');
  assert.deepEqual([row.before.value, row.during.value, row.after, row.change], [0, 2, null, null]);
  assert.equal(placementResults({ pitches: [], placements: [] }, span, '/x').during.value, null);
  assert.equal(placementResults({ pitches: [{}], placements: [] }, span, '/x').during.value, 0);
});

test('a planner campaign and its outreach are one campaign, and deleting it keeps the logged work', async () => {
  const { eq } = await import('drizzle-orm');
  const { getDb } = await import('../lib/db');
  const { campaignContent, campaignPlans, prCampaigns, prPitches, projects, users } = await import('../lib/db/schema');
  const { adoptCampaign, approvedPitch, deleteCampaign, getCampaignActivity, getCampaigns, insertCampaign } = await import('../lib/media-relations');
  const db = await getDb();
  const [user] = await db.insert(users).values({ email: 'pr@example.test', name: 'PR', passwordHash: 'x' } as never).returning();
  const [brand, other] = await db.insert(projects).values([{ name: 'Linked', keywords: [] }, { name: 'Elsewhere', keywords: [] }]).returning();
  const make = (name: string) => db.transaction((tx) => insertCampaign(tx, { projectId: brand.id, name, goal: 'sales' }));
  const [first, second] = [await make('Launch'), await make('Launch')];
  const plan = async (id: number) => (await db.select().from(campaignPlans).where(eq(campaignPlans.id, id)))[0];
  const names = async () => (await getCampaigns(brand.id)).map(({ name, planId }) => [name, planId]).toSorted();
  assert.deepEqual(await names(), [['Launch', first.planId], ['Launch', second.planId]], 'two planner campaigns may share a name');
  await db.update(campaignPlans).set({ name: 'Renamed' }).where(eq(campaignPlans.id, second.planId));
  assert.ok((await names()).some(([name]) => name === 'Renamed'));

  const [draft, approved, post] = await db.insert(campaignContent).values([{ planId: first.planId, channel: 'pitch', parts: { subject: 'Draft' } }, { planId: first.planId, channel: 'pitch', parts: { subject: 'News' }, approvedAt: new Date() }, { planId: first.planId, channel: 'x', parts: { subject: 'No' }, approvedAt: new Date() }]).returning();
  assert.deepEqual([await approvedPitch(first.prId, draft.id), await approvedPitch(first.prId, approved.id), await approvedPitch(first.prId, post.id), await approvedPitch(second.prId, approved.id)], [null, 'News', null, null]);

  await db.insert(prCampaigns).values({ projectId: brand.id, name: 'launch' });
  await db.insert(prPitches).values({ campaignId: first.prId, contentId: approved.id, recipient: 'Desk', subject: 'News', status: 'sent', activityDate: '2026-12-08' });
  await deleteCampaign(await plan(first.planId));
  await deleteCampaign(await plan(second.planId));
  assert.deepEqual(await names(), [[`Launch (${first.planId})`, null], ['launch', null]].toSorted(), 'logged work stays under a free name, an empty log goes');
  const { pitches } = await getCampaignActivity(brand.id, first.prId);
  assert.deepEqual(pitches.map(({ subject, contentId }) => [subject, contentId]), [['News', null]]);

  assert.equal(await adoptCampaign(other.id, first.prId, 'trust', user.id), null, 'another brand cannot take it');
  const adopted = await adoptCampaign(brand.id, first.prId, 'trust', user.id);
  assert.equal((await plan(adopted!)).name, `Launch (${first.planId})`);
  assert.equal(await adoptCampaign(brand.id, first.prId, 'trust', user.id), null, 'only once');
  assert.equal((await getCampaignActivity(brand.id, first.prId)).pitches.length, 1);
});

test('campaigns made before the link get their outreach row when the database is upgraded', async () => {
  const { sql } = await import('drizzle-orm');
  const { getDb } = await import('../lib/db');
  const { migrate } = await import('../lib/db/migrate');
  const { campaignPlans, projects } = await import('../lib/db/schema');
  const { getCampaigns } = await import('../lib/media-relations');
  const db = await getDb();
  const [brand] = await db.insert(projects).values({ name: 'Older', keywords: [] }).returning();
  const [plan] = await db.insert(campaignPlans).values({ projectId: brand.id, name: 'Before the link', goal: 'sales' }).returning();
  await db.execute(sql`delete from schema_migrations where version = 8`);
  assert.deepEqual(await migrate(db), [8]);
  assert.deepEqual((await getCampaigns(brand.id)).map(({ name, planId }) => [name, planId]), [['Before the link', plan.id]]);
});
