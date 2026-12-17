import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeRadarParams, radarDayCount, radarPage, radarParams, readRadarScope } from '../lib/radar-scope';

test('Radar links inherit brand, custom dates, and source without replacing drill-down filters', () => {
  const selection = readRadarScope(new URLSearchParams('rs=1&brand=34&period=custom&start=2020-12-01&end=2020-12-07&source=instagram'));
  assert.ok(selection);
  const next = mergeRadarParams(new URLSearchParams('kind=article&topic=launch'), radarParams(selection));
  const result = readRadarScope(next);
  assert.equal(result?.brand, 34);
  assert.equal(result?.source, 'instagram');
  assert.equal(result?.from, '2020-11-30T18:30:00.000Z');
  assert.equal(result?.to, '2020-12-07T18:30:00.000Z');
  assert.equal(radarDayCount(result!), 7);
  assert.equal(next.get('kind'), 'article');
  assert.equal(next.get('topic'), 'launch');
});

test('a bookmarked brand and explicit All sources take precedence over saved filters', () => {
  const saved = new URLSearchParams('rs=1&brand=34&period=30d&source=instagram');
  const bookmark = new URLSearchParams('rs=1&brand=35&period=90d&source=&metric=articles');
  const resolved = readRadarScope(mergeRadarParams(bookmark, saved));
  assert.equal(resolved?.brand, 35);
  assert.equal(resolved?.period, '90d');
  assert.equal(resolved?.source, undefined);
  assert.equal(radarPage('/intelligence/evidence'), true);
  assert.equal(radarPage('/api/refresh'), false);
  assert.equal(radarPage('/share/example'), false);
});
