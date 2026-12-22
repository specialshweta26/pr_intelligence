import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { attributionDays, AttributionError, connectBrand, connectedBrands, disconnectBrand, parseAttribution, readAttribution } from '../lib/attribution';
import { getMeta } from '../lib/db';
import { fakeCdp, madeUpOrders, report, type Fake } from './attribution-fake';

const dir = mkdtempSync(join(tmpdir(), 'agilitas-attribution-'));
before(() => { process.env.PGLITE_DIR = dir; delete process.env.DATABASE_URL; delete process.env.DEMO_MODE; });
after(() => rmSync(dir, { recursive: true, force: true }));
const refuses = (reason: string, words?: RegExp) => (error: unknown) => error instanceof AttributionError && error.reason === reason && (!words || words.test(error.message));

test('the report adds up, and anything else is refused', () => {
  const data = parseAttribution(report(madeUpOrders('2026-12-20', '2026-12-21'), ['a.example'], '2026-12-20', '2026-12-21'));
  const total = (rows: { orders: number }[]) => rows.reduce((all, { orders }) => all + orders, 0);
  assert.deepEqual([data.totals.orders, total(data.first), total(data.last), total(data.trend), data.trend.length, data.hourly], [60, 60, 60, 60, 2, false]);
  assert.equal(total(Object.values(data.matrix).flatMap((row) => Object.values(row))), 60);
  assert.equal(data.last.find(({ bucket }) => bucket === 'none')?.group, 'none', 'an untraced order has no group');
  for (const body of [null, [], {}, { error: 'x' }, { totals: { orders: '5' }, first: [], last: [] }]) assert.throws(() => parseAttribution(body), refuses('request'));
});

test('periods stay inside what the CDP allows', () => {
  assert.deepEqual(attributionDays({ start: '2026-12-01', end: '2026-12-31' }, '2026-12-22'), { start: '2026-12-01', end: '2026-12-22', cut: false });
  assert.deepEqual(attributionDays({ start: '2026-01-01', end: '2026-12-22' }, '2026-12-22'), { start: '2026-09-22', end: '2026-12-22', cut: true });
  assert.equal(attributionDays({ start: '2027-01-01', end: '2027-01-02' }, '2026-12-22'), null);
});

test('each brand reads with its own key and never another brand’s store', async () => {
  const cdp: Fake = { asked: [], keys: { 'key-one': ['one.example'], 'key-two': ['two.example'], 'key-both': ['one.example', 'two.example'], 'key-pair': ['three.example', 'three-b.example'], 'key-none': [] } };
  const send = fakeCdp(cdp);
  assert.deepEqual(await connectBrand(1, 'key-one', { send }), ['one.example']);
  await assert.rejects(connectBrand(2, 'key-one', { send }), refuses('stores', /already uses/));
  await assert.rejects(connectBrand(2, 'key-both', { send, several: true }), refuses('stores', /another brand/));
  await assert.rejects(connectBrand(2, 'key-wrong', { send }), refuses('key'));
  await assert.rejects(connectBrand(2, 'key-none', { send }), refuses('stores', /no store/));
  await assert.rejects(connectBrand(3, 'key-pair', { send }), refuses('stores', /tick the box/));
  await connectBrand(2, 'key-two', { send });
  await connectBrand(3, 'key-pair', { send, several: true });
  assert.deepEqual(await connectedBrands(), { 1: ['one.example'], 2: ['two.example'], 3: ['three.example', 'three-b.example'] });
  assert.doesNotMatch(JSON.stringify(await getMeta('cdp_keys_v1')), /key-one|key-two/, 'keys are stored encrypted');

  const days = { start: '2026-12-20', end: '2026-12-21' };
  const today = { today: '2026-12-22', send };
  cdp.asked.length = 0;
  await Promise.all([readAttribution(1, days, today), readAttribution(1, days, today)]);
  await readAttribution(1, days, today);
  assert.deepEqual(cdp.asked, [{ key: 'key-one', query: { from: '2026-12-20', to: '2026-12-21', timeZone: 'Asia/Kolkata' } }], 'one question for the same days');
  await readAttribution(2, days, today);
  assert.equal(cdp.asked.at(-1)?.key, 'key-two');

  cdp.keys['key-one'] = ['one.example', 'two.example'];
  await assert.rejects(readAttribution(1, { ...days, start: '2026-12-19' }, today), refuses('stores', /two\.example/), 'a key that starts reading more is stopped');
  for (const [status, reason] of [[503, 'wait'], [403, 'access'], [429, 'limit'], [500, 'temporary'], [400, 'request']] as const) {
    cdp.status = status;
    await assert.rejects(readAttribution(2, { ...days, start: '2026-12-18' }, today), refuses(reason));
  }
  await disconnectBrand(1);
  await assert.rejects(readAttribution(1, days, today), refuses('key'), 'a removed key leaves nothing readable');
});
