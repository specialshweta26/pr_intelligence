import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { avoided, CHANNELS, checksOf, onlyFrom, parseParts, sourcesOf } from '../lib/campaign-content';
import { compareSides } from '../lib/campaign-research';
import { against, nextTest, type ResultRow } from '../lib/campaign-results';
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
