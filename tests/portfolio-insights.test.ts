import assert from 'node:assert/strict';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { cleanHeadline } from '@/lib/headline';
import type { BrandPulseRow } from '@/lib/intelligence-query';
import { intelligenceScope } from '@/lib/intelligence-scope';
import { netSentiment, rank } from '@/lib/portfolio';
import { carriedScope, usesDefaultPeriod } from '@/lib/agilitas-scope';
import { themeOf, themes } from '@/lib/themes';
import { trendPoints } from '@/lib/trend';

const row = (value: Partial<BrandPulseRow>): BrandPulseRow => ({
  section: 'slot', kind: 'article', label: '', detail: null, items: 0, previous: 0, positive: 0, neutral: 0, mixed: 0,
  negative: 0, unclassified: 0, interactions: null, ...value,
} as BrandPulseRow);

test('spelling variants of a topic share one theme', () => {
  assert.equal(themeOf('Investment'), themeOf('investments'));
  assert.equal(themeOf(' Brand Partnership '), 'partnership');
  assert.equal(themeOf('weather'), 'other');
});

test('Postgres and JavaScript assign the same theme', async () => {
  const db = new PGlite();
  const topics = ['Investment', 'investments', 'Virat Kohli', 'customer service', 'sale', 'wholesale', 'CEO', 'ceos', 'fit', 'fitness', 'running shoes',
    'brand partnership', 'store opening', 'IPL 2026', 'weather', 'limited edition', 'ASICS', 'dealers', 'deals', 'style', 'प्रदर्शन'];
  const rule = `case ${themes.flatMap(({ id, pattern }) => pattern ? [`when lower(trim($1::text)) ~ '${pattern}' then '${id}'`] : []).join(' ')} else 'other' end`;
  for (const topic of topics) {
    const { rows } = await db.query<{ theme: string }>(`select ${rule} as theme`, [topic]);
    assert.equal(rows[0].theme, themeOf(topic), topic);
  }
  await db.close();
});

test('net sentiment counts mixed items and ignores unclassified ones', () => {
  assert.equal(netSentiment({ positive: 3, neutral: 1, mixed: 1, negative: 1 }), 100 * 2 / 6);
  assert.equal(netSentiment({ positive: 0, neutral: 0, mixed: 0, negative: 0 }), null);
});

test('ranking merges news and social rows of one label and drops empty ones', () => {
  const ranked = rank([row({ label: 'a', items: 2 }), row({ label: 'b', items: 3 }), row({ label: 'a', kind: 'post', items: 4 }), row({ label: 'c', previous: 5 })]);
  assert.deepEqual(ranked.map(({ label, items, article, post }) => [label, items, article.items, post.items]), [['a', 6, 2, 4], ['b', 3, 3, 0]]);
});

test('the trend uses days for a range and hours for one day, without drawing the future', () => {
  const now = new Date('2026-12-15T05:00:00Z'); // 10:30 IST
  const week = intelligenceScope({ period: '7d' }, now);
  const days = trendPoints(week, [{ key: 'x', rows: [row({ label: '2026-12-09', items: 4 }), row({ label: '2026-12-02', previous: 2 })], href: (from, to) => `${from}|${to}` }], now);
  assert.equal(days.length, 7);
  assert.deepEqual([days[0].key, days[0].values.x.items, days[0].values.x.previous], ['2026-12-09', 4, 2]);
  assert.equal(days[0].hrefs.x, '2026-12-08T18:30:00.000Z|2026-12-09T18:30:00.000Z');
  const hours = trendPoints(intelligenceScope({ period: 'today' }, now), [{ key: 'x', rows: [], href: () => '' }], now);
  assert.equal(hours.length, 11);
  assert.equal(hours.at(-1)?.label, '10:00');
});

test('insight pages default to the shared period unless they carry dates of their own', () => {
  assert.equal(usesDefaultPeriod('/insights/sov', new URLSearchParams()), true);
  assert.equal(usesDefaultPeriod('/listening', new URLSearchParams('giorni=7')), false);
  assert.equal(usesDefaultPeriod('/settings', new URLSearchParams()), false);
});

test('opening one source does not filter the rest of the app', () => {
  const scope = intelligenceScope({ source: 'instagram' });
  assert.equal(carriedScope('/intelligence/evidence', scope)?.source, undefined);
  assert.equal(carriedScope('/kpi', scope)?.source, 'instagram');
});

test('a publisher suffix is removed from a headline', () => {
  assert.equal(cleanHeadline('one8 raises funds - Mint', 'Mint'), 'one8 raises funds');
  assert.equal(cleanHeadline('one8 - a story', 'Mint'), 'one8 - a story');
});
