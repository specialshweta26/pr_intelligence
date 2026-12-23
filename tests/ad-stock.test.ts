import assert from 'node:assert/strict';
import test from 'node:test';
import { adStockOf, lowReason, lowText, productFinder } from '../lib/ad-stock';
import { actionsOf, type Facts, type Style } from '../lib/week';

const ad = (name: string, more: Partial<Parameters<typeof adStockOf>[0][number]> = {}) => ({ id: name, name, adset: '', campaign: '', status: 'ACTIVE', spend: 100, url: null, ...more });
const style = (name: string, more: Partial<Style> = {}): Style => ({ name, versions: 4, weekly: 100, stock: 1000, cover: 10, excess: 400, price: 5000_00, low: { versions: 0, weekly: 0 }, ...more });

test('products are found in ad names however people write them', () => {
  const find = productFinder(['Wave XVIII Signature', 'Wave XVIII OG', 'Calm Edge', 'Hat 175', 'Swift Rush', '25 Hour', '25 Hour Tracks', 'Cricket', 'Dash 5 Runner', 'Dash 7 Runner']);
  const of = (name: string, adset = '', campaign = '') => find({ name, adset, campaign });
  assert.deepEqual(of('Video_Wave18_Signature_Red'), ['Wave XVIII Signature']);
  assert.deepEqual(of('4842580 Wave_Signature_White_PDP'), ['Wave XVIII Signature'], 'the number may be left out');
  assert.deepEqual([of('CALMEdge | Static'), of('Carousel_Hat(175)_20.12'), of('Video_Swift rush')], [['Calm Edge'], ['Hat 175'], ['Swift Rush']]);
  assert.deepEqual(of('Review', '', 'Prospect_Wave18_OG/Signature_IN').toSorted(), ['Wave XVIII OG', 'Wave XVIII Signature']);
  assert.deepEqual(of('25 Hour Tracks Static'), ['25 Hour Tracks'], 'the longest name only');
  assert.deepEqual(of('CalmEdge_PDP', '', 'Wave18_OG'), ['Calm Edge'], 'the ad knows better than its campaign');
  assert.deepEqual(of('Unboxing', 'Women', 'Wave18_OG'), ['Wave XVIII OG']);
  assert.deepEqual([of('Catalog_Sneakers_15/10/26'), of('Cricket offer'), of('Dash Runner')], [[], [], []], 'catalogues, one-word names and unclear short names are not guessed');
});

test('too little stock is told apart from unknown stock', () => {
  assert.equal(lowReason(style('A')), null);
  assert.equal(lowReason(style('A', { stock: null, cover: null, low: { versions: 4, weekly: 100 } })), null);
  assert.equal(lowReason(style('A', { stock: 0, cover: 0 })), 'out');
  assert.equal(lowReason(style('A', { stock: 150, cover: 1.5 })), 'weeks');
  assert.equal(lowReason(style('A', { low: { versions: 1, weekly: 50 } })), 'sizes');
  assert.match(lowText({ style: style('A', { stock: 150, cover: 1.5 }), reason: 'weeks' }), /150 left and sells about 100 a week, so stock lasts 1\.5 weeks/);
});

test('only running ads are checked, and what cannot be checked is said', () => {
  const styles = [style('Calm Edge', { stock: 50, cover: 0.5, excess: 0 }), style('Swift Rush'), style('Hat 175', { stock: null, cover: null, excess: 0 }), style('Idle Shoe', { excess: 900 }), style('Broken Shoe', { excess: 5000, low: { versions: 3, weekly: 80 } })];
  const ads = [ad('CalmEdge 1', { spend: 300 }), ad('CalmEdge 2', { spend: 500 }), ad('CalmEdge old', { status: 'PAUSED', spend: 9000 }), ad('CalmEdge Notify-Me', { spend: 50 }), ad('SwiftRush', { spend: 100 }), ad('Hat 175', { spend: 40 }), ad('Catalogue', { spend: 10 }), ad('CalmEdge new', { spend: 0 })];
  const result = adStockOf(ads, styles);
  assert.deepEqual([result.running, result.spend, result.checked], [6, 1000, 950], 'unknown stock and catalogues are not checked');
  assert.deepEqual(result.low.map((entry) => [entry.style.name, entry.reason, entry.spend, entry.ads.length]), [['Calm Edge', 'weeks', 800, 2]]);
  assert.deepEqual(result.instead.map(({ name }) => name), ['Idle Shoe'], 'not one that is advertised already, nor one whose best sizes are gone');
  assert.deepEqual(adStockOf([], styles).low, []);
  const quiet: Facts = { orders: null, tone: [], due: [], styles: null, targetWeeks: 6, planned: [], ads: null, adStock: result, search: null };
  assert.match(actionsOf(quiet)[0].title, /Pause the ads for Calm Edge/);
  assert.match(actionsOf(quiet)[0].why, /80% of ad spend/);
  assert.deepEqual(actionsOf({ ...quiet, adStock: { ...result, spend: 100_000 } }), [], 'a tiny part of the budget is not one of the three things to do');
});
