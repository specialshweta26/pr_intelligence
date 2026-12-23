import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after } from 'node:test';
import type { Product } from '../lib/marketing/products';
import { actionsOf, changeOf, channelsOf, overclaim, rivalsOf, stylesOf, weekOf, type Facts } from '../lib/week';

const dir = mkdtempSync(join(tmpdir(), 'agilitas-week-'));
process.env.PGLITE_DIR = dir; delete process.env.DATABASE_URL; delete process.env.DEMO_MODE;
after(() => rmSync(dir, { recursive: true, force: true }));
const now = new Date('2026-12-23T06:00:00Z');

test('a week is seven full days and never holds today', () => {
  const week = weekOf('2026-12-23');
  assert.deepEqual(week, { start: '2026-12-16', end: '2026-12-22', previousStart: '2026-12-09', previousEnd: '2026-12-15', latest: true, earlier: '2026-12-15', later: null });
  const old = weekOf('2026-12-23', '2026-12-15');
  assert.deepEqual([old.start, old.latest, old.later], ['2026-12-09', false, '2026-12-22']);
  for (const wrong of ['2026-12-23', '2027-01-01', '2026-02-30', 'x', '2020-01-01']) assert.equal(weekOf('2026-12-23', wrong).end, '2026-12-22', wrong);
});

const product = (article: string, name: string, onHand: number | null, weekly: number, more: Partial<Product> = {}): Product => ({ article, name, category: 'Shoes', image: null, price: 100000, cost: null, onHand, reserved: 0, blocked: 0, weekly, sizes: null, restricted: false, returnPct: null, asOf: now.toISOString(), ...more });
const rules = { targetWeeks: 6, staleHours: 48 };

test('sizes and colours of one product are added together', () => {
  const [runner, cap] = stylesOf([product('A07', 'Runner', 10, 40), product('A08', 'Runner', 900, 60), product('C', 'Cap', 500, 5), product('X', 'Secret', 9, 999, { restricted: true })], rules, now);
  assert.deepEqual([runner.name, runner.versions, runner.weekly, runner.stock, runner.excess, runner.low], ['Runner', 2, 100, 910, 310, { versions: 1, weekly: 40 }]);
  assert.equal(runner.cover, 9.1);
  assert.deepEqual([cap.name, cap.excess], ['Cap', 470]);
  const [unknown] = stylesOf([product('A', 'Runner', null, 40), product('B', 'Runner', 5, 1)], rules, now);
  assert.deepEqual([unknown.stock, unknown.cover, unknown.excess], [null, null, 0], 'unknown stock is not zero');
  assert.equal(stylesOf([product('A', 'Runner', 5, 40, { asOf: '2026-12-01T00:00:00Z' })], rules, now)[0].low.versions, 0, 'an old stock figure raises no alarm');
});

test('a handful of earlier orders gives no percentage, and Meta’s claim is compared with the shop', () => {
  assert.deepEqual([changeOf(1719, 2), changeOf(150, 100), changeOf(5, 0), changeOf(3_000_000, 14_999, 2)], [null, 50, null, null]);
  assert.deepEqual([overclaim(540, 340, 490), overclaim(450, 340, 490), overclaim(350, 340, 490), overclaim(0, 0, 490)], ['all', 'paid', null, null]);
});

const quiet: Facts = { orders: null, tone: [], due: [], styles: null, targetWeeks: 6, planned: [], ads: null, adStock: null, search: null };
const channel = (group: 'Paid' | 'Direct', orders: number, before: number) => ({ group, orders, before, revenue: orders });

test('actions follow fixed rules, problems first, three at most', () => {
  assert.deepEqual(actionsOf(quiet), []);
  const all = actionsOf({ ...quiet, orders: { now: 60, before: 100, channels: [channel('Paid', 20, 55), channel('Direct', 40, 45)] }, tone: [{ theme: 'fit', label: 'Fit', negative: 6, items: 30 }],
    due: [{ id: 7, name: 'Launch', start: '2026-12-26', status: 'Draft' }], search: { query: 'runner', impressions: 900, clicks: 2, position: 3 } });
  assert.deepEqual(all.map(({ kind }) => kind), ['orders', 'tone', 'campaign']);
  assert.match(all[0].why, /60 orders, 40% fewer than the 100 .*“Paid”: 55 to 20/);
  assert.deepEqual(actionsOf({ ...quiet, orders: { now: 5, before: 20, channels: [] } }), [], 'too few orders to call it a fall');
  assert.deepEqual(actionsOf({ ...quiet, orders: { now: 85, before: 100, channels: [] } }), []);
  assert.deepEqual(actionsOf({ ...quiet, tone: [{ theme: 'fit', label: 'Fit', negative: 6, items: 300 }] }), [], 'a few complaints among many posts');
});

test('stock and ad rules name the right product and campaign', () => {
  const styles = stylesOf([product('A07', 'Runner', 10, 40), product('A08', 'Runner', 900, 60), product('C', 'Cap', 500, 5)], rules, now);
  const [restock, promote] = actionsOf({ ...quiet, styles });
  assert.match(`${restock.title} ${restock.why}`, /Restock Runner.*1 of its 2 colour and size versions.*about 40 a week/);
  assert.equal(promote.title, 'Plan a campaign for Cap', 'a product that is running out is not also promoted');
  assert.equal(actionsOf({ ...quiet, styles, planned: ['Cap'] }).length, 1);
  const ads = { spend: 1000, value: 4000, purchases: 40, campaigns: [{ name: 'Good', spend: 700, value: 3800 }, { name: 'Weak', spend: 250, value: 200 }, { name: 'Tiny', spend: 50, value: 0 }] };
  assert.match(actionsOf({ ...quiet, ads })[0].title, /“Weak”/);
  assert.deepEqual(actionsOf({ ...quiet, ads: { ...ads, purchases: 3 } }), [], 'too few purchases to compare');
});

test('channels add up their sources, and another name of the brand is no rival', () => {
  const last = (rows: [string, 'Paid' | 'Organic', number][]) => ({ last: rows.map(([bucket, group, orders]) => ({ bucket, group, orders, revenue: orders * 10, newCustomers: 0 })) });
  assert.deepEqual(channelsOf(last([['search', 'Organic', 3], ['social', 'Organic', 2], ['paid', 'Paid', 9]]), last([['paid', 'Paid', 4]])).map(({ group, orders, before }) => [group, orders, before]), [['Paid', 9, 4], ['Organic', 5, 0]]);
  const { own, rivals } = rivalsOf([{ name: 'Synth', keywords: ['Synth'], isOwnBrand: 1 }, { name: 'Synth India', keywords: ['Synth India'], isOwnBrand: 0 }, { name: 'Rival', keywords: ['Rival'], isOwnBrand: 0 }, { name: 'Empty', keywords: [], isOwnBrand: 0 }]);
  assert.deepEqual([own?.name, rivals.map(({ name }) => name)], ['Synth', ['Rival']]);
});

test('a brand without connections shows unknown figures, and each count equals the items behind its link', async () => {
  const [{ getDb }, schema, { weekFacts, salesOf }, { getIntelligenceEvidence }, { scopedContext }] = await Promise.all([import('../lib/db'), import('../lib/db/schema'), import('../lib/week-data'), import('../lib/intelligence-query'), import('../lib/intelligence-context')]);
  const db = await getDb();
  const [user] = await db.insert(schema.users).values({ name: 'Owner', email: 'w@test.invalid', passwordHash: 'x' }).returning();
  const [project] = await db.insert(schema.projects).values({ name: 'Synth', ownerId: user.id }).returning();
  await db.insert(schema.benchmarkEntities).values([{ projectId: project.id, name: 'Synth', keywords: ['Synth', 'Synthetic shoes'], isOwnBrand: 1 }, { projectId: project.id, name: 'Rival', keywords: ['Rival'] }]);
  const row = (id: string, content: string, day: string, sentiment: string | null = null): typeof schema.mentions.$inferInsert => ({ projectId: project.id, source: 'instagram', externalId: id, kind: 'post', url: `https://example.com/${id}`, content, sentiment, publishedAt: new Date(`${day}T10:00:00+05:30`), fetchedAt: new Date('2026-12-14T00:00:00Z') });
  await db.insert(schema.mentions).values([row('1', 'Synth is good', '2026-12-16', 'positive'), row('2', 'Synth or Rival?', '2026-12-22', 'negative'), row('3', 'Synth today', '2026-12-23'), row('4', 'Synth before', '2026-12-10'), row('5', 'synth plain', '2026-12-18')]);
  const week = weekOf('2026-12-23');
  const facts = await weekFacts(project, user, week, '2026-12-23', now, true);
  assert.deepEqual([facts.all.items, facts.all.previous, facts.compared], [3, 1, false], 'collecting began inside the earlier week, so nothing is compared');
  assert.deepEqual([facts.rated, facts.rateable], [2, 3]);
  assert.deepEqual(facts.voices.map(({ name, now: n }) => [name, n]), [['Synth', 3], ['Rival', 1]]);
  assert.deepEqual([facts.search, facts.ads, facts.styles], [null, null, null]);
  const behind = async (more = {}) => (await getIntelligenceEvidence(await scopedContext(project, { ...facts.scope, ...more }, true), { page: 1 })).total;
  assert.deepEqual([await behind(), await behind({ q: 'Rival' })], [facts.all.items, facts.voices[1].now]);
  assert.deepEqual([(await salesOf(project.id, week, '2026-12-23', true)).state, (await salesOf(project.id, week, '2026-12-23', false)).state], ['off', 'hidden']);
});
