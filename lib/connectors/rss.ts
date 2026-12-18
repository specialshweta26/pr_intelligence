import { XMLParser, XMLValidator } from 'fast-xml-parser';
import type { Connector, RawMention } from './types';
import { fetchText, stripHtml, truncate, publishedDate } from './util';
import { MAX_PROJECT_FEEDS } from '@/lib/feed-registry';

// Feed RSS/Atom personalizzati: qualsiasi sito che espone un feed
// (testate, blog, Google Alerts, subreddit, canali YouTube…).
// Modello watchlist: i feed si configurano per progetto in Gestione progetti.

type RssItem = {
  title?: unknown; link?: unknown; pubDate?: string; description?: unknown;
  'content:encoded'?: unknown; guid?: unknown;
  'dc:creator'?: unknown; author?: unknown;
  source?: unknown;
  // Atom
  updated?: string; published?: string; summary?: unknown; content?: unknown; id?: string;
};

const text = (v: unknown): string => {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'object' && '#text' in (v as Record<string, unknown>)) {
    return String((v as Record<string, unknown>)['#text'] ?? '');
  }
  return String(v);
};

function atomLink(link: unknown): string {
  if (typeof link === 'string') return link;
  const links = Array.isArray(link) ? link : [link];
  for (const l of links) {
    const o = l as Record<string, unknown> | null;
    if (o?.['@_href'] && (!o['@_rel'] || o['@_rel'] === 'alternate')) return String(o['@_href']);
  }
  return '';
}

async function fetchFeed(url: string): Promise<RawMention[]> {
  const xml = (await fetchText(url)).trim();
  if (XMLValidator.validate(xml) !== true) throw new Error('Invalid RSS or Atom XML.');
  const parsed = new XMLParser({ ignoreAttributes: false }).parse(xml);
  const feedHost = new URL(url).host.replace(/^www\./, '');
  const googleNews = feedHost === 'news.google.com';
  if (!parsed?.rss?.channel && !parsed?.feed) throw new Error('URL did not return an RSS or Atom feed.');

  // RSS 2.0 oppure Atom
  let items: RssItem[] = parsed?.rss?.channel?.item ?? parsed?.feed?.entry ?? [];
  if (!Array.isArray(items)) items = [items];
  const feedTitle = text(parsed?.rss?.channel?.title ?? parsed?.feed?.title) || feedHost;

  return items.slice(0, googleNews ? 60 : 40).map((it) => {
    const title = stripHtml(text(it.title));
    const link = atomLink(it.link) || text(it.link && typeof it.link === 'object' && '#text' in it.link ? it.link['#text'] : undefined)
      || text(it.guid) || it.id || '';
    const body = stripHtml(text(it['content:encoded']) || text(it.description) || text(it.summary) || text(it.content));
    const date = it.pubDate ?? it.published ?? it.updated;
    const author = it.author && typeof it.author === 'object' && 'name' in it.author ? it.author.name : it.author;
    const byline = text(it['dc:creator'] ?? author);
    return {
      source: googleNews ? 'googlenews' : 'rss',
      externalId: link || `${feedHost}:${title}`,
      url: link || undefined,
      title,
      content: truncate(body || title, 1000),
      author: byline && !byline.includes('@') ? byline : undefined,
      community: googleNews ? text(it.source) || feedTitle : feedTitle,
      publishedAt: publishedDate(date),
    } satisfies RawMention;
  }).filter((m) => m.title && !Number.isNaN(m.publishedAt.getTime()));
}

export const rss: Connector = {
  id: 'rss',
  label: 'Custom RSS feeds',
  tier: 'free',
  enabled: () => true,
  async fetchMentions(query) {
    const urls = [...new Set(query.rssFeeds ?? [])].filter((url) => /^https?:\/\//i.test(url)).slice(0, MAX_PROJECT_FEEDS);
    // Bounded parallelism, with all feeds attempted even if an entire batch fails.
    const workers = Array.from({ length: Math.min(urls.length, 8) }, (_, slot) => async () => {
      const results: PromiseSettledResult<RawMention[]>[] = [];
      for (let index = slot; index < urls.length; index += 8) {
        results.push(...await Promise.allSettled([fetchFeed(urls[index])]));
      }
      return results;
    });
    const results = (await Promise.all(workers.map((run) => run()))).flat();
    const first = results[0];
    if (first?.status === 'rejected' && results.every((result) => result.status === 'rejected')) throw first.reason;
    return results.flatMap((result) => result.status === 'fulfilled' ? result.value : []);
  },
};
