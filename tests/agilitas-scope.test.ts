import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeAgilitasParams, agilitasDayCount, agilitasPage, agilitasParams, readAgilitasScope } from '../lib/agilitas-scope';

test('Agilitas Brand Intelligence links inherit brand, custom dates, and source without replacing drill-down filters', () => {
  const selection = readAgilitasScope(new URLSearchParams('rs=1&brand=34&period=custom&start=2020-12-01&end=2020-12-07&source=instagram'));
  assert.ok(selection);
  const next = mergeAgilitasParams(new URLSearchParams('kind=article&topic=launch'), agilitasParams(selection));
  const result = readAgilitasScope(next);
  assert.equal(result?.brand, 34);
  assert.equal(result?.source, 'instagram');
  assert.equal(result?.from, '2020-11-30T18:30:00.000Z');
  assert.equal(result?.to, '2020-12-07T18:30:00.000Z');
  assert.equal(agilitasDayCount(result!), 7);
  assert.equal(next.get('kind'), 'article');
  assert.equal(next.get('topic'), 'launch');
});

test('a bookmarked brand and explicit All sources take precedence over saved filters', () => {
  const saved = new URLSearchParams('rs=1&brand=34&period=30d&source=instagram');
  const bookmark = new URLSearchParams('rs=1&brand=35&period=90d&source=&metric=articles');
  const resolved = readAgilitasScope(mergeAgilitasParams(bookmark, saved));
  assert.equal(resolved?.brand, 35);
  assert.equal(resolved?.period, '90d');
  assert.equal(resolved?.source, undefined);
  assert.equal(agilitasPage('/intelligence/evidence'), true);
  assert.equal(agilitasPage('/api/refresh'), false);
  assert.equal(agilitasPage('/share/example'), false);
});
