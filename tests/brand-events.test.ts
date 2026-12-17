import assert from 'node:assert/strict';
import test from 'node:test';
import { groupBrandEvents, type EventCoverageItem } from '../lib/brand-events';

const groupOne8Events = (items: EventCoverageItem[], visibleIds?: ReadonlySet<number>) =>
  groupBrandEvents(items, { one8: true, visibleIds });

function article(id: number, title: string, lead: EventCoverageItem['lead'], url = `https://example.com/${id}`, day = 10): EventCoverageItem {
  return { lead, mention: { id, title, url, publishedAt: new Date(Date.UTC(2026, 10, day)), content: '', source: 'googlenews', kind: 'article' } as EventCoverageItem['mention'] };
}

test('one8 groups different angles on the same event and counts each article once', () => {
  const groups = groupOne8Events([
    article(1, 'Virat Kohli’s Agilitas stake rises after one8 merger', 'kohli'),
    article(2, 'One8, Agilitas merger okayed, Virat’s share up', 'brand'),
    article(3, 'Kohli becomes Agilitas shareholder after one8 merger', 'kohli'),
    article(4, 'Virat Kohli’s Agilitas stake rises after one8 merger', 'kohli', 'https://example.com/1?utm_source=rss'),
    article(5, 'Blinkit partners with one8 for 18-hour Seam XVIII sneaker', 'brand'),
    article(6, 'one8 Seam XVIII gets limited Blinkit drop', 'brand'),
  ]);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups.find((event) => event.title.includes('merger'))?.counts, { kohli: 2, brand: 1, unclear: 0 });
  assert.equal(groups.find((event) => event.title.includes('merger'))?.lead, 'kohli');
  assert.equal(groups.find((event) => event.title.includes('Blinkit'))?.items.length, 2);
});

test('different launches stay separate and equal coverage has no majority lead', () => {
  const groups = groupOne8Events([
    article(1, 'one8 launches a performance shoe for distance running in Mumbai', 'brand'),
    article(2, 'one8 launches a performance shoe for distance running in Mumbai', 'kohli'),
    article(3, 'one8 launches training apparel in Bengaluru', 'brand'),
    article(4, 'one8 launches a performance shoe for distance running in Mumbai', 'brand', undefined, 27),
  ]);
  assert.equal(groups.length, 3);
  assert.equal(groups.find((event) => event.items.length === 2)?.lead, 'unclear');
});

test('Instagram engagement and lead are counted once, with related product chatter separated from event attribution', () => {
  const sneakerDrop = article(1, 'one8 brings Seam XVIII sneakers to Blinkit for an 18-hour drop', 'brand');
  const post = (id: number, content: string, url = `https://instagram.com/p/${id}`): EventCoverageItem => ({
    ...article(id, '', 'unclear', url),
    mention: { ...article(id, '', 'unclear', url).mention, source: 'instagram', kind: 'post', content, engagement: { likes: 12, comments: 4 } },
  });
  const items = [
    sneakerDrop,
    post(2, 'one8 brings the Seam XVIII limited drop to Blinkit'),
    post(3, 'Finally got them! #one8 #seamxviiisignature #viratkohli'),
    post(4, 'Finally got them! #one8 #seamxviiisignature #viratkohli', 'https://instagram.com/p/3?utm_source=share'),
    post(5, 'Great shoes! #viratkohli #one8'),
  ];
  const [event] = groupOne8Events(items);
  assert.equal(event.items.length, 3);
  assert.equal(event.lead, 'brand');
  assert.deepEqual(event.sources.find(({ source }) => source === 'instagram'), {
    source: 'instagram', items: 2, articles: 0, posts: 2, related: 1, counts: { kohli: 0, brand: 1, unclear: 1 },
    interactions: { likes: 24, comments: 8, shares: null, views: null, measuredItems: 2 },
  });
  assert.equal(event.sources.find(({ source }) => source === 'googlenews')?.interactions.measuredItems, 0);
  const [filtered] = groupOne8Events(items, new Set([3]));
  assert.equal(filtered.title, event.title);
  assert.equal(filtered.lead, null);
  assert.equal(filtered.items[0].related, true);
});

function social(id: number, source: string, content: string, url: string, engagement?: EventCoverageItem['mention']['engagement']): EventCoverageItem {
  const item = article(id, '', 'unclear', url);
  return { ...item, mention: { ...item.mention, source, kind: 'post', content, engagement: engagement ?? null } };
}

test('any brand groups a launch across press, Instagram, Facebook and X and deduplicates links', () => {
  const url = 'https://example.com/aero';
  const launch = 'Acme launches Aero Velocity sneakers at Phoenix Mall';
  const rows = [
    article(1, launch, 'unclear', url),
    article(2, launch, 'unclear', `${url}?utm_source=news`),
    article(3, launch, 'unclear', 'https://other.example/acme-phoenix'),
    social(4, 'instagram', 'Acme Aero Velocity sneakers at Phoenix Mall #AeroVelocity', 'https://instagram.com/p/4', { likes: 42 }),
    social(5, 'facebook', 'Acme announced this today. https://example.com/aero?fbclid=ref', 'https://facebook.com/5', { comments: 0, shares: 5 }),
    social(6, 'x', 'Acme launches Aero Velocity sneakers at Phoenix Mall', 'https://x.com/acme/status/6', { views: 1000 }),
    social(7, 'x', 'Acme launches Aero Velocity sneakers at Phoenix Mall', 'https://twitter.com/i/status/6?utm_medium=share', { views: 1000 }),
    article(8, 'Acme launches Forest Trail jackets in Mumbai', 'unclear'),
    social(9, 'instagram', 'I love Acme sneakers', 'https://instagram.com/p/9', { likes: 400 }),
  ];

  const groups = groupBrandEvents(rows, { subjectTerms: ['Acme'] });
  assert.equal(groups.length, 2);
  const event = groups.find((group) => group.title === launch)!;
  assert.deepEqual(event.sources.map(({ source, articles, posts }) => [source, articles, posts]), [
    ['googlenews', 2, 0], ['facebook', 0, 1], ['instagram', 0, 1], ['x', 0, 1],
  ]);
  assert.equal(event.one8, false);
  assert.equal(event.lead, null);
  assert.equal(event.interactions, 47);
  assert.deepEqual(event.sources.find(({ source }) => source === 'x')?.interactions,
    { likes: null, comments: null, shares: null, views: 1000, measuredItems: 0 });
  const [filtered] = groupBrandEvents(rows, { subjectTerms: ['Acme'], visibleIds: new Set([5]) });
  assert.equal(filtered.title, launch);
  assert.equal(filtered.items.length, 1);
});

test('one8 attributes event coverage on Facebook and X while keeping mixed sources visible', () => {
  const title = 'one8 launches Seam XVIII on Blinkit in an 18-hour drop';
  const [event] = groupOne8Events([
    article(1, title, 'brand'),
    social(2, 'facebook', title, 'https://facebook.com/2', { shares: 4 }),
    social(3, 'x', 'Virat Kohli launches one8 Seam XVIII on Blinkit for a limited drop', 'https://x.com/one8/status/3', { likes: 11 }),
  ]);
  assert.equal(event.lead, 'brand');
  assert.deepEqual(event.counts, { brand: 2, kohli: 1, unclear: 0 });
  assert.equal(event.interactions, 15);
});

test('publisher links take precedence over a matching Google News wrapper', () => {
  const title = 'Acme launches the Night Run capsule';
  const wrapped = article(2, `${title} - Running Daily`, 'unclear', 'https://news.google.com/rss/articles/wrapped');
  wrapped.mention.community = 'Running Daily';
  const direct = article(1, title, 'unclear', 'https://running.example/night-run');
  direct.mention.community = 'Running Daily';
  direct.mention.source = 'rss';
  assert.equal(groupBrandEvents([wrapped, direct])[0].items[0].mention.id, 1);
  assert.equal(groupBrandEvents([wrapped, direct])[0].items.length, 1);
  assert.equal(groupBrandEvents([wrapped, direct], { visibleIds: new Set([2]) })[0].items[0].mention.id, 2);
});
