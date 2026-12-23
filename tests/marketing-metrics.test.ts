import assert from 'node:assert/strict';
import test from 'node:test';
import { assign, reasonsFor, segment } from '../lib/marketing/audience';
import { availableToPromise, breakEven, contributionOf, excessUnits, hideSmall, incremental, largestDiscount, reconcile, roas, shareOrder, toMinor, unitContribution, weeksOfCover, type SaleRecord } from '../lib/marketing/metrics';
import { checkOffer, groupProducts, holds, rankProducts, screen, type Product } from '../lib/marketing/products';
import { sampleProducts, sampleProfiles, SAMPLE_RULES } from '../lib/marketing/sample';

const now = new Date('2026-12-23T06:00:00Z');
const rules = { skipBoughtDays: 14, skipMessagedDays: 3, holdoutPct: 10 };

test('stock that can be promised, cover and extra stock', () => {
  const units = availableToPromise({ onHand: 1200, reserved: 100, blocked: 50, safety: 50 });
  assert.deepEqual([units, weeksOfCover(units, 100), excessUnits(units, 100, 6)], [1000, 10, 400]);
  assert.equal(availableToPromise({ onHand: 1200, reserved: null, blocked: 0, safety: 0 }), null, 'a missing figure is not zero');
  assert.deepEqual([weeksOfCover(500, 0), excessUnits(500, 0, 6), weeksOfCover(-20, 10)], [null, null, 0]);
});

test('each cost is taken off once, and a missing one leaves the margin unknown', () => {
  const costs = { price: 2950_00, cost: 1050_00, variable: 150_00, taxPct: 18 };
  assert.deepEqual(unitContribution(costs, 20), { pays: 2360_00, net: 2000_00, contribution: 800_00, marginPct: 40 });
  assert.equal(unitContribution({ ...costs, cost: null }, 20).contribution, null);
  assert.equal(unitContribution({ ...costs, taxPct: null }, 20).net, null);
  const most = largestDiscount(costs, 30)!;
  assert.ok(unitContribution(costs, most).marginPct! >= 30 && unitContribution(costs, most + 1).marginPct! < 30);
  assert.equal(largestDiscount({ ...costs, cost: 2400_00 }, 30), null);
  assert.deepEqual([breakEven(20_000_00, 800_00), breakEven(100, 0), roas(500, 0), roas(500, 100)], [25, null, null, 5]);
  assert.deepEqual([toMinor('₹1,20,000.5'), toMinor('20000'), toMinor('-5'), toMinor('12.345'), toMinor('')], [120_000_50, 20_000_00, null, null, null]);
});

test('extra profit against the people held back', () => {
  const result = incremental({ assigned: 9000, buyers: 270, contribution: 270 * 800_00 }, { assigned: 1000, buyers: 20, contribution: 20 * 800_00 }, 20_000_00)!;
  assert.deepEqual([result.rate, result.base, Math.round(result.points * 100) / 100, result.extraBuyers, result.contribution, result.net], [0.03, 0.02, 1, 90, 72_000_00, 52_000_00]);
  assert.equal(incremental({ assigned: 9000, buyers: 1, contribution: 1 }, { assigned: 0, buyers: 0, contribution: 0 }, 0), null, 'nobody held back, nothing to compare');
  assert.equal(incremental({ assigned: 10, buyers: 1, contribution: null }, { assigned: 10, buyers: 0, contribution: 0 }, 0)!.net, null);
});

test('a repeated order, its sales posting and a partial refund are one sale and one refund', () => {
  const order: SaleRecord = { source: 'shop', id: 'o1', order: '#1', kind: 'order', net: 2000_00, units: 2 };
  const refund: SaleRecord = { source: 'shop', id: 'r1', order: '#1', kind: 'refund', net: -500_00, units: 1, restocked: 1 };
  const { sales, refunds, repeated, unmatched } = reconcile([{ source: 'sap', id: 'p9', order: '#1', kind: 'posting', net: 1990_00, units: 2 }, order, order, refund, refund, { ...refund, id: 'r2', order: '#404' }]);
  assert.deepEqual([sales.length, sales[0].net, sales[0].refunded, refunds, repeated, unmatched.length], [1, 2000_00, 500_00, 1, 2, 1]);
  assert.equal(contributionOf(sales, { cost: 300_00, variable: 50_00 }), 2000_00 - 500_00 - 300_00 - 100_00);
  assert.equal(contributionOf(sales, { cost: null, variable: 0 }), null);
});

test('an order is never credited more than once in all', () => {
  assert.equal([...shareOrder(['a', 'b', 'a', 'c']).values()].reduce((all, share) => all + share, 0), 1);
  assert.equal(shareOrder(['', '']).size, 0);
});

test('people are left out for each reason, and split the same way every time', () => {
  const profiles = sampleProfiles(1);
  const first = segment(profiles, rules, 'campaign-7');
  assert.deepEqual([first.total, first.leftOut, first.eligible, first.a, first.b, first.holdout], [12_000, 2000, 10_000, 4500, 4500, 1000]);
  assert.ok(Object.values(first.reasons).reduce((all, n) => all + n, 0) > 2000, 'some have two reasons but are counted once');
  assert.deepEqual([...segment(profiles.toReversed(), rules, 'campaign-7').groups].toSorted(), [...first.groups].toSorted());
  assert.notDeepEqual([...segment(profiles, rules, 'campaign-8').groups].toSorted(), [...first.groups].toSorted());
  assert.equal(assign(['x', 'x', 'y'], 0, 's').size, 2);
  assert.deepEqual(reasonsFor({ id: 'x', agreed: null, blocked: false, contact: true, boughtDays: null, messagedDays: null }, rules), ['agreed'], 'no record of consent counts as no');
  assert.deepEqual([hideSmall(12), hideSmall(0), hideSmall(1200)], ['Fewer than 50', '0', '1,200']);
});

test('products that may not be promoted are left out with a reason before anything is ranked', () => {
  const { ready, out } = rankProducts(sampleProducts(now), SAMPLE_RULES, now);
  assert.deepEqual(ready.map(({ product }) => product.article), ['SAMPLE-A', 'SAMPLE-C', 'SAMPLE-D']);
  assert.deepEqual([ready[0].available, ready[0].cover, ready[0].excess], [1000, 10, 400]);
  const alone = rankProducts(sampleProducts(now).filter(({ article }) => article === 'SAMPLE-A').map((product) => ({ ...product, talk: { now: 90, before: null } })), SAMPLE_RULES, now).ready[0];
  assert.ok(!alone.reasons.some((reason) => /talk/.test(reason)), 'without earlier days nothing is called a rise');
  const why = Object.fromEntries(out.map(({ product, excluded }) => [product.article, excluded.join(' ')]));
  assert.match(why['SAMPLE-B'], /Core sizes/);
  assert.match(why['SAMPLE-E'], /under the 30% floor/);
  assert.match(why['SAMPLE-F'], /not to be promoted/);
  assert.match(why['SAMPLE-G'], /no sales/);
  assert.match(why['SAMPLE-H'], /older than 48 hours/);
  assert.match(why['SAMPLE-I'], /healthy speed/);
});

test('an offer is refused when margin, stock or a cost is missing', () => {
  const [a] = sampleProducts(now);
  const offer = { discountPct: 20, units: 300, budget: 20_000_00 };
  assert.deepEqual(checkOffer(a, SAMPLE_RULES, offer, now).issues, []);
  assert.match(checkOffer(a, SAMPLE_RULES, { ...offer, discountPct: 45 }, now).issues[0].text, /The most you can give is \d+%/);
  assert.match(checkOffer(a, SAMPLE_RULES, { ...offer, units: 1001 }, now).issues[0].text, /1,000 can be promised/);
  assert.match(checkOffer(a, { ...SAMPLE_RULES, taxPct: null }, offer, now).issues[0].text, /tax rate is missing/);
});

test('colours and sizes with one name and price are one product', () => {
  const row = (article: string, onHand: number | null, weekly: number, more: Partial<Product> = {}): Product => ({ article, name: 'Synthetic Runner', category: 'Shoes', image: null, price: 5000_00, cost: null, onHand, reserved: 0, blocked: 0, weekly, sizes: null, restricted: false, returnPct: null, asOf: now.toISOString(), ...more });
  const [runner, dearer, cap] = groupProducts([row('R08', 700, 60, { cost: 2000_00 }), row('R07', 500, 20, { cost: 1000_00 }), row('R09', 10, 20), row('R20', 90, 5, { price: 6000_00 }), row('C1', 5, 1, { name: 'Cap' })]);
  assert.deepEqual([runner.article, runner.onHand, runner.weekly, runner.cost], ['R07', 1210, 100, 1750_00], 'the cost is the average by units sold, without the version whose cost is unknown');
  assert.deepEqual(runner.versions, { articles: ['R07', 'R08', 'R09'], nearlyOut: 1, nearlyOutWeekly: 20 });
  assert.deepEqual([dearer.article, dearer.price, dearer.versions, cap.name], ['R20', 6000_00, undefined, 'Cap'], 'another price is another product, and a single row stays as it is');
  assert.ok(holds(runner, 'R09') && holds(cap, 'C1') && !holds(runner, 'R20'));
  const rules = { ...SAMPLE_RULES, safety: 50 };
  assert.deepEqual([screen(runner, rules, now).available, screen(runner, rules, now).excess], [1160, 560], 'the safety stock is taken off once');
  assert.equal(groupProducts([row('A', null, 5), row('B', 9, 5)])[0].onHand, null, 'unknown stock stays unknown');
  const [hollow] = groupProducts([row('A', 5, 80), row('B', 5000, 20)]);
  assert.match(screen(hollow, rules, now).excluded.join(' '), /behind 80% of its sales have under a week of stock/);
});
