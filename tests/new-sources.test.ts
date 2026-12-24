import { test } from 'node:test';
import assert from 'node:assert/strict';
import { languageCode, newsdataQuery, parseNewsdataDate, toMention } from '../lib/connectors/newsdata';
import { lemmyText, literalMatch } from '../lib/connectors/lemmy';
import { episodeToMention, feedLanguage, podcastIndexHeaders } from '../lib/connectors/podcastindex';
import { excerptAround } from '../lib/connectors/util';
import { newscatcher } from '../lib/connectors/newscatcher';
import { rss } from '../lib/connectors/rss';
import { newsapi } from '../lib/connectors/newsapi';
import { newsapiAi, onlyInClosingLinks } from '../lib/connectors/newsapi-ai';
import { gdelt } from '../lib/connectors/gdelt';
import { youtube } from '../lib/connectors/youtube';
import { collectInstagramHashtag } from '../lib/connectors/instagram';
import { brandHashtags, dueInstagramHashtags } from '../lib/instagram-watchlist';

const q = (anyTerms: string[], allTerms: string[] = [], excludeTerms: string[] = []) => ({
  anyTerms, allTerms, excludeTerms, languages: [], countries: [],
});

test('Instagram requests three pages of 50 and counts overlapping IDs once', async (t) => {
  let pages = 0;
  const request = t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input);
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer fixture-only');
    assert.equal(url.searchParams.has('access_token'), false);
    if (url.pathname.endsWith('/ig_hashtag_search')) return Response.json({ data: [{ id: '123' }] });
    assert.equal(url.searchParams.get('limit'), '50');
    assert.equal(url.searchParams.get('after'), pages ? 'same-cursor' : null);
    const firstId = pages++ * 49;
    return Response.json({
      data: Array.from({ length: 50 }, (_, index) => ({
        id: String(firstId + index), caption: 'one8', media_type: 'VIDEO',
        permalink: index === 0 ? 'https://www.instagram.com/reel/example/' : 'https://www.instagram.com/p/example/',
      })),
      paging: { next: 'https://graph.facebook.com/v21.0/123/recent_media?after=same-cursor&access_token=discard' },
    });
  });
  const result = await collectInstagramHashtag('one8', { accountId: '456', token: 'fixture-only' });
  assert.equal(result.issue, undefined);
  assert.equal(result.pages, 3);
  assert.equal(result.found, 148);
  assert.equal(result.mentions.length, 148);
  assert.equal(result.mentions[0].instagramFormat, 'reel');
  assert.equal(result.mentions[1].instagramFormat, 'video');
  assert.equal(request.mock.callCount(), 4);
});

test('a refresh checks every hashtag that is due, unchecked ones first in watchlist order', () => {
  const now = new Date('2026-12-15T12:00:00Z');
  const at = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();
  const tags = ['main', 'fresh', 'old', 'older', 'failed', 'new', 'quota'];
  assert.deepEqual(dueInstagramHashtags(tags, [], now), tags);
  assert.deepEqual(dueInstagramHashtags(tags, [
    { tag: 'main', state: 'ok', checkedAt: at(5) }, { tag: 'fresh', state: 'ok', checkedAt: at(5) },
    { tag: 'old', state: 'ok', checkedAt: at(90) }, { tag: 'older', state: 'ok', checkedAt: at(900) },
    { tag: 'failed', state: 'error', checkedAt: at(5) }, { tag: 'quota', state: 'quota', checkedAt: at(5) },
  ], now), ['main', 'failed', 'new', 'quota', 'older', 'old']);
  assert.deepEqual(dueInstagramHashtags([], [], now), []);
});

test('Instagram reads more pages only for hashtags about the brand, and stops at posts it has seen', async (t) => {
  const start = Date.parse('2026-12-17T12:00:00Z');
  let pages = 0;
  let caption = 'one8';
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    if (new URL(input).pathname.endsWith('/ig_hashtag_search')) return Response.json({ data: [{ id: '123' }] });
    const page = pages++;
    // One page covers an hour.
    return Response.json({ data: Array.from({ length: 50 }, (_, index) => ({ id: `${page}-${index}`, caption, timestamp: new Date(start - page * 3_600_000 - index * 60_000).toISOString() })),
      paging: { next: 'https://graph.facebook.com/v21.0/123/recent_media?after=more' } });
  });
  const read = async (options: Parameters<typeof collectInstagramHashtag>[2]) => { pages = 0; return (await collectInstagramHashtag('one8', { accountId: '456', token: 'fixture-only' }, options)).found; };
  const relevant = ({ content }: { content: string }) => content.includes('one8');
  assert.equal(await read({ relevant }), 500);
  assert.equal(await read({ relevant, since: new Date(start - 90 * 60_000) }), 150);
  caption = 'other shoes';
  assert.equal(await read({ relevant }), 150);
});

test('between refreshes only the main hashtag and those about the brand are checked', () => {
  const result = (tag: string, found: number, matched: number, state: 'ok' | 'quota' = 'ok') => ({ tag, found, matched, state });
  assert.deepEqual(brandHashtags(['main', 'good', 'quiet', 'general', 'quota', 'unknown'],
    [result('main', 150, 0), result('good', 6, 5), result('quiet', 0, 0), result('general', 150, 0), result('quota', 0, 0, 'quota')]), ['main', 'good', 'quiet']);
});

test('Instagram repeats a dropped request once, but never a refused one', async (t) => {
  const connection = { accountId: '456', token: 'fixture-only' };
  let calls = 0;
  let reply = () => Response.json({ data: [] });
  t.mock.method(globalThis, 'fetch', async (input: string | URL) => {
    // After a refusal the account's own list is read, to tell the weekly limit apart. Only hashtag requests are counted.
    if (String(input).includes('/recently_searched_hashtags')) return Response.json({ data: [] });
    if (++calls === 1) throw new DOMException('timed out', 'TimeoutError');
    return reply();
  });
  assert.equal((await collectInstagramHashtag('one8', connection)).issue, undefined);
  assert.equal(calls, 2);
  reply = () => new Response('', { status: 400 });
  assert.equal((await collectInstagramHashtag('one8', connection)).issue, 'Meta returned HTTP 400.');
  assert.equal(calls, 3);
});

test('NewsAPI sends its key in a header and explains unauthorized credentials', async (t) => {
  const prior = process.env.NEWSAPI_KEY;
  process.env.NEWSAPI_KEY = 'fixture-only';
  t.after(() => {
    if (prior === undefined) delete process.env.NEWSAPI_KEY;
    else process.env.NEWSAPI_KEY = prior;
  });
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(new URL(url).searchParams.has('apiKey'), false);
    assert.equal(new Headers(init.headers).get('x-api-key'), 'fixture-only');
    return Response.json({ status: 'error', code: 'apiKeyInvalid' }, { status: 401 });
  });
  await assert.rejects(newsapi.fetchMentions(q(['one8'])), /rejected the API key \(HTTP 401\)/);
});

test('NewsAPI.ai keeps its key out of the address, asks for one country and keeps the part that names the brand', async (t) => {
  const prior = process.env.NEWSAPI_AI_KEY;
  process.env.NEWSAPI_AI_KEY = 'fixture-only';
  t.after(() => { if (prior === undefined) delete process.env.NEWSAPI_AI_KEY; else process.env.NEWSAPI_AI_KEY = prior; });
  let reply = () => Response.json({ articles: { results: [
    { uri: '1', title: 'Sportswear deals', body: `${'Other news. '.repeat(400)}Hoka opens in Mumbai. ${'More about it. '.repeat(40)}`, url: 'https://news.example/1', lang: 'eng', dateTimePub: '2026-12-16T05:00:00Z', source: { title: 'Daily' }, authors: [{ name: 'A Reporter' }] },
    { uri: '2', title: 'No date', url: 'https://news.example/2' },
  ] } });
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url.includes('fixture-only'), false);
    const body = JSON.parse(String(init.body));
    assert.deepEqual([body.apiKey, body.keyword, body.keywordOper, body.lang, body.sourceLocationUri], ['fixture-only', ['Hoka', 'Agilitas'], 'or', ['eng'], 'http://en.wikipedia.org/wiki/India']);
    return reply();
  });
  const query = { ...q(['Hoka', 'Agilitas', 'Hoka']), languages: ['en'], countries: ['in'] };
  const found = await newsapiAi.fetchMentions(query);
  assert.equal(found.length, 1);
  assert.match(found[0].content, /Hoka opens in Mumbai/);
  assert.ok(found[0].content.length <= 1500);
  assert.deepEqual([found[0].source, found[0].community, found[0].author, found[0].language, found[0].country], ['newsapi_ai', 'Daily', 'A Reporter', 'en', 'in']);
  reply = () => Response.json({ error: 'The API key is not valid' }, { status: 401 });
  await assert.rejects(newsapiAi.fetchMentions(query), /rejected the API key/);
});

test('an article that names the brand only in its closing links is left out', () => {
  const story = 'Gold demand rose this year. '.repeat(100);
  assert.equal(onlyInClosingLinks('Gold demand', `${story}Agilitas brings HOKA to India ADB signs a loan`, ['Hoka', 'Agilitas']), true);
  assert.equal(onlyInClosingLinks('Hoka and gold', `${story}Agilitas brings HOKA to India`, ['Hoka']), false);
  assert.equal(onlyInClosingLinks('Gold demand', `Hoka said so. ${story}Agilitas brings HOKA to India`, ['Hoka']), false);
  assert.equal(onlyInClosingLinks('Shoes', 'Nike faces Hoka.', ['Hoka']), false);
});

test('GDELT observes a provider cooldown before serving queued searches', async (t) => {
  const request = t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(new URL(url).searchParams.get('query'), '(Agilitas) sourcecountry:IN');
    return new Response('Too many requests', { status: 429, headers: { 'Retry-After': '120' } });
  });
  const first = gdelt.fetchMentions({ ...q(['Agilitas']), countries: ['in'] });
  const second = gdelt.fetchMentions(q(['one8']));
  const outcomes = await Promise.allSettled([first, second]);
  assert.equal(request.mock.callCount(), 1);
  for (const outcome of outcomes) {
    assert.equal(outcome.status, 'rejected');
    assert.match(String(outcome.reason), /HTTP 429/);
  }
});

test('RSS keeps each project feed list separate and preserves bylines and publishers', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.includes('broken')) return new Response('<html>Not a feed</html>');
    const google = url.includes('news.google.com');
    const source = google ? '<source url="https://industry.example">Industry Daily</source>' : '<dc:creator>Sam Reporter</dc:creator>';
    return new Response(` \n<?xml version="1.0"?><rss xmlns:dc="http://purl.org/dc/elements/1.1/"><channel>
      <title>General Headline Feed</title><item><title>Footwear launch</title><link>${url.split('?')[0]}</link>
      <pubDate>Thu, 10 Dec 2026 09:00:00 GMT</pubDate>${source}</item></channel></rss>`);
  });
  const [a, b] = await Promise.all([
    rss.fetchMentions({ ...q([]), rssFeeds: ['https://publisher.example/rss', 'https://publisher.example/broken'] }),
    rss.fetchMentions({ ...q([]), rssFeeds: ['https://news.google.com/rss/search?q=footwear'] }),
  ]);
  assert.deepEqual(a.map(({ source, author, community }) => [source, author, community]), [['rss', 'Sam Reporter', 'General Headline Feed']]);
  assert.deepEqual(b.map(({ source, author, community }) => [source, author, community]), [['googlenews', undefined, 'Industry Daily']]);
  await assert.rejects(rss.fetchMentions({ ...q([]), rssFeeds: ['https://publisher.example/broken'] }), /RSS or Atom/);
});

test('NewsCatcher sends a scoped query and preserves the original publication and date', async (t) => {
  const prior = process.env.NEWSCATCHER_API_KEY;
  process.env.NEWSCATCHER_API_KEY = 'test-key';
  t.after(() => {
    if (prior === undefined) delete process.env.NEWSCATCHER_API_KEY;
    else process.env.NEWSCATCHER_API_KEY = prior;
  });
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const request = new URL(url);
    assert.equal(request.origin, 'https://v3-api.newscatcherapi.com');
    assert.equal(request.pathname, '/api/search');
    assert.equal(request.searchParams.get('q'), '("one8") AND ("sportswear" OR "footwear") AND NOT "one8 Commune"');
    assert.equal(request.searchParams.get('lang'), 'en');
    assert.equal(request.search.includes('test-key'), false);
    assert.equal(new Headers(init.headers).get('x-api-token'), 'test-key');
    return Response.json({ status: 'ok', articles: [
      { id: 'article-1', title: 'one8 footwear expansion', link: 'https://example.com/one8', name_source: 'Sport Daily',
        published_date: '2026-12-10 09:00:00', description: '<b>Original excerpt.</b>', language: 'en' },
      { id: 'bad-date', title: 'Missing timestamp', link: 'https://example.com/invalid' },
    ] });
  });
  const records = await newscatcher.fetchMentions({ ...q(['one8'], [], ['one8 Commune']), groups: [['sportswear', 'footwear']] });
  assert.equal(records.length, 1);
  assert.deepEqual([records[0].community, records[0].content, records[0].publishedAt.toISOString()],
    ['Sport Daily', 'Original excerpt.', '2026-12-10T09:00:00.000Z']);
});

// --- NewsData.io ---------------------------------------------------------------

test('la query NewsData non supera i cento caratteri', () => {
  const terms = Array.from({ length: 30 }, (_, i) => `termine numero ${i}`);
  const out = newsdataQuery(q(terms, ['vincolo'], ['escluso']));
  assert.ok(out.length <= 100, `${out.length} caratteri: "${out}"`);
  assert.ok(out.startsWith('("termine numero 0" OR'));
});

test('la query NewsData porta AND e NOT solo se c\'è spazio', () => {
  assert.equal(newsdataQuery(q(['Anthropic'], ['Claude'], ['musica'])), 'Anthropic AND Claude NOT musica');
  assert.equal(newsdataQuery(q([])), '');
});

test('le date di NewsData sono UTC anche se non lo dicono', () => {
  // Senza la Z, "2026-09-16 14:26:45" verrebbe letta nel fuso del server.
  assert.equal(parseNewsdataDate('2026-09-16 14:26:45').toISOString(), '2026-09-16T14:26:45.000Z');
  assert.ok(Number.isNaN(parseNewsdataDate(undefined).getTime()));
});

test('il segnaposto del piano gratuito non diventa il testo dell\'articolo', () => {
  const m = toMention({
    article_id: 'a1', title: 'Titolo', link: 'https://x.it/a',
    description: 'Il sommario vero.', content: 'ONLY AVAILABLE IN PAID PLANS',
    pubDate: '2026-09-16 10:00:00', source_name: 'La Testata', language: 'italian', country: ['italy'],
  });
  assert.ok(m);
  assert.equal(m.content, 'Il sommario vero.');
  assert.equal(m.language, 'it');
  assert.equal(m.country, 'italy');
  assert.equal(m.author, 'La Testata');
});

test('un articolo senza titolo o link si scarta', () => {
  assert.equal(toMention({ title: 'x' }), null);
  assert.equal(toMention({ link: 'https://x' }), null);
});

test('le lingue per esteso diventano codici', () => {
  assert.equal(languageCode('English'), 'en');
  assert.equal(languageCode('it'), 'it');
  assert.equal(languageCode('klingon'), undefined);
});

// --- Lemmy -------------------------------------------------------------------

test('il markdown di Lemmy diventa testo leggibile', () => {
  const t = lemmyText('![](https://img/x.jpg) Secondo [Politico](https://politico.com) il **63%** degli americani');
  assert.equal(t, 'Secondo Politico il 63% degli americani');
});

test('la corrispondenza di Lemmy è letterale', () => {
  assert.equal(literalMatch('Claude', 'Anthropic rilascia Claude 5'), true);
  assert.equal(literalMatch('Claude', 'the CLAUDS survey'), false);
});

// --- Podcast Index -----------------------------------------------------------------

test('la firma di Podcast Index è lo SHA-1 di chiave + segreto + data', async () => {
  const h = await podcastIndexHeaders('KEY', 'SECRET', 1613713388 * 1000);
  assert.equal(h['X-Auth-Date'], '1613713388');
  assert.equal(h.Authorization, 'ff125b7e8565a2a52f5900320f6cd498e7468ff8');
  assert.equal(h['X-Auth-Key'], 'KEY');
  assert.ok(h['User-Agent'].length > 0);
});

test('un episodio che non nomina il termine si scarta', () => {
  const base = { id: 1, title: 'Puntata 12', description: 'Parliamo di calcio', datePublished: 1_790_000_000 };
  assert.equal(episodeToMention(base, 'Anthropic'), null);
  const m = episodeToMention({ ...base, description: 'Ospite da Anthropic', feedTitle: 'Tech Talk', duration: 3600 }, 'anthropic');
  assert.ok(m);
  assert.equal(m.community, 'Tech Talk · 60 min');
  assert.equal(m.publishedAt.getTime(), 1_790_000_000_000);
});

test('la lingua del feed diventa un codice', () => {
  assert.equal(feedLanguage('it-IT'), 'it');
  assert.equal(feedLanguage('en-us'), 'en');
  assert.equal(feedLanguage(''), undefined);
});

test('l\'estratto di un testo lungo contiene il termine cercato', () => {
  const text = `${'parole di contorno '.repeat(200)}qui si parla di Anthropic e del resto ${'altro testo '.repeat(50)}`;
  const out = excerptAround(text, 'anthropic', 300);
  assert.ok(out.includes('Anthropic'));
  assert.ok(out.length <= 300);
  assert.ok(out.startsWith('…'));
  // Un testo breve resta com'è.
  assert.equal(excerptAround('breve Anthropic', 'anthropic', 300), 'breve Anthropic');
});

test('YouTube reads 50 videos a search, with their full descriptions', async (t) => {
  const prior = process.env.YOUTUBE_API_KEY;
  process.env.YOUTUBE_API_KEY = 'fixture-only';
  t.after(() => { if (prior === undefined) delete process.env.YOUTUBE_API_KEY; else process.env.YOUTUBE_API_KEY = prior; });
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input);
    const snippet = { title: 'New shoes', description: 'A short text…', channelTitle: 'Channel', publishedAt: '2026-12-17T08:00:00Z' };
    if (url.pathname.endsWith('/search')) {
      assert.equal(url.searchParams.get('maxResults'), '50');
      return Response.json({ items: [{ id: { videoId: 'a' }, snippet }, { id: { videoId: 'b' }, snippet }] });
    }
    return Response.json({ items: [{ id: 'a', snippet: { description: 'A longer text that names one8' }, statistics: { viewCount: '7' } }] });
  });
  const videos = await youtube.fetchMentions(q(['one8']));
  assert.deepEqual(videos.map(({ content, reach }) => [content, reach]), [['A longer text that names one8', 7], ['A short text…', 0]]);
});
