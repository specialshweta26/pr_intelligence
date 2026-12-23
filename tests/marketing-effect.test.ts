import assert from 'node:assert/strict';
import test from 'node:test';
import { effectOf, type UnitSales } from '../lib/marketing/effect';
import type { Product } from '../lib/marketing/products';

const item = (article: string, more: Partial<Product> = {}): Product => ({ article, name: `Shoe ${article}`, category: 'Shoes', image: null, price: 5000_00, cost: null, onHand: 100, reserved: 0, blocked: 0, weekly: 10, sizes: null, restricted: false, returnPct: null, asOf: '2026-12-20T00:00:00Z', ...more });
const others = Array.from({ length: 8 }, (_, i) => item(`O${i}`));
const base: UnitSales = Object.fromEntries(others.map(({ article }) => [article, [100, 150, 100]]));
const judge = (mine: [number, number, number], more: Partial<Parameters<typeof effectOf>[0]> = {}) => effectOf({ product: { name: 'Mine', price: 5000_00, category: 'Shoes', articles: ['M1', 'M2'] }, products: others, sales: { ...base, M1: mine }, busy: [], peaks: [], days: 7, hasAfter: false, ...more });

test('a rise that every similar product had too is no effect', () => {
  const same = judge([100, 150, 0]);
  assert.deepEqual([same.verdict, same.expected, same.extra, same.after], ['same', 150, 0, null]);
  const better = judge([100, 240, 90], { hasAfter: true });
  assert.deepEqual([better.verdict, better.extra, better.beaten, better.after, better.typicalAfter], ['better', 90, 8, 90, 1]);
  assert.equal(judge([100, 180, 0]).verdict, 'same', 'beating them by a little is not enough');
  assert.equal(judge([100, 60, 0]).verdict, 'worse');
  assert.equal(judge([100, 150, 0], { sales: { ...base, O1: [900, 0, 0], M1: [100, 150, 0] } }).extra, 0, 'one product that ran out does not move the yardstick');
  assert.equal(judge([100, 240, 0], { sales: { ...base, O3: [100, 300, 0], M1: [50, 120, 0], M2: [50, 120, 0] } }).verdict, 'same', 'one similar product did better without a campaign');
});

test('no verdict from small numbers, too few products or orders recorded in one day', () => {
  assert.equal(judge([10, 200, 0]).verdict, 'few');
  assert.deepEqual([judge([0, 200, 0]).verdict, judge([0, 200, 0]).expected], ['few', null]);
  assert.equal(judge([100, 240, 0], { busy: ['Shoe O1'] }).verdict, 'few');
  const batch = [{ day: '2026-12-20', share: 0.85 }];
  assert.equal(judge([100, 240, 0], { peaks: batch }).verdict, 'batch');
  assert.equal(judge([100, 240, 0], { peaks: batch, days: 2 }).verdict, 'better', 'in two days one always holds half');
});

test('only products of the same category and a like price are compared, never another price of the same one', () => {
  const odd = [item('P1', { category: 'Socks' }), item('P2', { price: 1000_00 }), item('P3', { name: 'Mine', price: 6000_00 }), item('P4', { restricted: true })];
  const sales = { ...base, ...Object.fromEntries(odd.map(({ article }) => [article, [100, 900, 0]])), M1: [100, 240, 0] } as UnitSales;
  assert.deepEqual(judge([0, 0, 0], { products: [...others, ...odd], sales }).similar.map(({ name }) => name).toSorted(), others.map(({ name }) => name));
});
