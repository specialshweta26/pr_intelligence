import type { mentions } from './db/schema';
import type { One8Lead } from './one8-coverage';
import { latestCoverageReview, type CoverageReview } from './coverage-decision';

type LeadCounts = Record<One8Lead, number>;
export type EventMention = Pick<typeof mentions.$inferSelect,
  'id' | 'kind' | 'title' | 'content' | 'articleText' | 'author' | 'authorHandle' | 'community' | 'source'
  | 'publishedAt' | 'language' | 'url' | 'externalId' | 'storyId' | 'engagement' | 'sentiment'
  | 'relevance' | 'relevanceReason' | 'topics' | 'fetchedAt' | 'country'>;
export type EventCoverageItem<M extends EventMention = EventMention> = {
  mention: M; lead: One8Lead; review?: CoverageReview | null; eventName?: string; owned?: boolean;
};
type MatchedItem<M extends EventMention> = EventCoverageItem<M> & { related: boolean };
export type EventSource = {
  source: string;
  items: number;
  articles: number;
  posts: number;
  related: number;
  counts: LeadCounts;
  interactions: { likes: number | null; comments: number | null; shares: number | null; views: number | null; measuredItems: number };
};
export type BrandEvent<M extends EventMention = EventMention> = {
  id: number;
  title: string;
  firstPublished: Date;
  lastPublished: Date;
  items: MatchedItem<M>[];
  counts: LeadCounts;
  lead: One8Lead | null;
  sources: EventSource[];
  interactions: number;
  one8: boolean;
};

const seamDrop = 'one8 Seam XVIII sneaker drop with Blinkit';
const namedEvents = [
  { terms: [/\bagilitas\b/, /\bmerg(?:er|es|ed)\b/], title: 'one8–Agilitas merger and Kohli’s stake increase' },
  { terms: [/\bblinkit\b/, /\bseam\s+(?:xviii|18)\b/, /\b(?:drop|limited|18.hour|partners|partnership)\b/], title: seamDrop },
  { terms: [/\blinkedin\b/, /\b(?:kohli|virat)\b/, /\b(?:debut\w*|joins?|first post)\b/], title: 'Virat Kohli’s LinkedIn debut as one8 co-founder' },
];

const commonWords = new Set('a an and after as at be by for from in is it its of on one8 our the their this to we with you your new today now official'.split(' '));
const storyWindow = 14 * 86_400_000;
const seamSignature = /\b(?:seam[\s_-]*(?:xviii|18)[\s_-]*signature|xviii\s+signature)\b/i;
const eventAction = /\b(?:acquir\w+|acquisition|announc\w+|campaign|collab\w*|debut\w*|drops?|dropped|events?|exhibition|inaugurat\w+|invest\w+|launch\w*|merg\w+|open(?:s|ed|ing)|partner\w*|pop[ -]up|premier\w+|releas\w+|relaunch\w*|showcase\w*|signs|teams up|unveil\w*)\b/i;

type CoverageIdentity = Pick<EventCoverageItem['mention'],
  'id' | 'kind' | 'community' | 'publishedAt' | 'title' | 'content' | 'author' | 'source' | 'url' | 'externalId'>;

function headline(article: { mention: CoverageIdentity }) {
  const { mention } = article;
  const title = (mention.title || mention.content).trim();
  const outlet = mention.community || mention.author;
  const suffix = ` - ${outlet}`;
  return outlet && title.toLowerCase().endsWith(suffix.toLowerCase()) ? title.slice(0, -suffix.length) : title;
}

function signature(title: string, subjectWords: ReadonlySet<string> = new Set()) {
  const text = title.replace(/https?:\/\/\S+/gi, '').replace(/([a-z])([A-Z])/g, '$1 $2').normalize('NFKC').toLowerCase();
  return [...new Set((text.match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter((word) => !commonWords.has(word) && !subjectWords.has(word)))];
}

function similar(first: string[], second: string[]) {
  const shared = first.filter((word) => second.includes(word)).length;
  return shared >= 4 && shared / (first.length + second.length - shared) >= 0.65;
}

export function coverageUrl(raw: string | null) {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    url.hash = '';
    url.hostname = url.hostname.replace(/^www\./i, '');
    url.pathname = url.pathname.replace(/\/+$/, '') || '/';
    const shortcode = (url.hostname === 'instagram.com' || url.hostname === 'm.instagram.com')
      && /^\/(?:p|reels?|tv)\/([\w-]+)$/.exec(url.pathname);
    if (shortcode) {
      url.hostname = 'instagram.com';
      url.pathname = `/p/${shortcode[1]}`;
    }
    if (url.hostname === 'twitter.com') url.hostname = 'x.com';
    const status = url.hostname === 'x.com' && url.pathname.match(/\/status\/(\d+)/);
    if (status) url.pathname = `/i/status/${status[1]}`;
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_\w+|fbclid|gclid|igsh|igshid)$/i.test(key) || (url.hostname === 'news.google.com' && key === 'oc')) {
        url.searchParams.delete(key);
      }
    }
    url.searchParams.sort();
    return url.href;
  } catch {
    return raw;
  }
}

export const isNewsWrapper = (url: string | null) => Boolean(url?.startsWith('https://news.google.com/'));

/** Group copies of a publication before computing counts or selecting a representative. */
export function coverageDuplicates<T extends { mention: CoverageIdentity }>(input: T[]) {
  const dated = [...input].sort((a, b) =>
    b.mention.publishedAt.getTime() - a.mention.publishedAt.getTime() || b.mention.id - a.mention.id);
  const publisherEdition = (item: T) => {
    const { kind, community, publishedAt } = item.mention;
    if (kind !== 'article' || !community) return undefined;
    const title = signature(headline(item)).join(' ');
    return title ? `${community.toLowerCase().trim()}:${publishedAt.toISOString().slice(0, 10)}:${title}` : undefined;
  };
  const publisherUrls = new Map<string, string>();
  for (const item of dated) {
    const edition = publisherEdition(item);
    const url = coverageUrl(item.mention.url);
    if (edition && url && !isNewsWrapper(url) && !publisherUrls.has(edition)) publisherUrls.set(edition, url);
  }
  const groups = new Map<string, T[]>();
  for (const item of dated) {
    const { mention } = item;
    const url = coverageUrl(mention.url);
    const direct = isNewsWrapper(url) && publisherUrls.get(publisherEdition(item) ?? '');
    const key = url ? `${mention.kind === 'article' ? 'article' : mention.source}:${direct || url}`
      : `${mention.source}:${mention.externalId ?? mention.id}`;
    const copies = groups.get(key);
    if (copies) copies.push(item);
    else groups.set(key, [item]);
  }
  return [...groups.values()];
}

function namedEvent(text: string) {
  const lower = text.toLowerCase();
  return namedEvents.find(({ terms }) => terms.every((term) => term.test(lower)))?.title;
}

function socialLead(caption: string): One8Lead {
  const prose = caption.replace(/[#@][\p{L}\p{N}_.]+/gu, '').replace(/https?:\/\/\S+/g, '').trim();
  const celebrity = /\b(?:virat\s+kohli|kohli)\b/i.test(prose);
  const brand = /\b(?:one8|agilitas|blinkit)\b/i.test(prose) || seamSignature.test(prose);
  if (/^[“"'\s]*(?:virat\s+kohli|kohli)\s+(?:debuts?|launch(?:es|ed)?|announces?|invests?|joins?|reveals?|raises?|becomes?)\b/i.test(prose)) return 'kohli';
  if (celebrity && !brand) return 'kohli';
  if (brand && !celebrity) return 'brand';
  return 'unclear';
}

type EventGroup<M extends EventMention> = {
  id: number; title: string; named?: string; words: string[]; identifiers: string[];
  items: MatchedItem<M>[]; anchor: Date; storyId: number | null; articleLinks: Set<string>;
};

export function eventSourceBreakdown(items: (EventCoverageItem & { related?: boolean })[]): EventSource[] {
  const sources = new Map<string, EventSource>();
  for (const { mention, lead, related } of items) {
    const source = sources.get(mention.source) ?? {
      source: mention.source, items: 0, articles: 0, posts: 0, related: 0, counts: { kohli: 0, brand: 0, unclear: 0 },
      interactions: { likes: null, comments: null, shares: null, views: null, measuredItems: 0 },
    };
    sources.set(mention.source, source);
    source.items++;
    if (mention.kind === 'article') source.articles++;
    else source.posts++;
    source.counts[lead]++;
    if (related) source.related++;
    if (mention.engagement) {
      const metrics = ['likes', 'comments', 'shares', 'views'] as const;
      if (metrics.slice(0, 3).some((metric) => Number.isFinite(mention.engagement?.[metric]))) source.interactions.measuredItems++;
      for (const metric of metrics) {
        const value = mention.engagement[metric];
        if (typeof value === 'number' && Number.isFinite(value)) {
          source.interactions[metric] = (source.interactions[metric] ?? 0) + value;
        }
      }
    }
  }
  return [...sources.values()].sort((a, b) => b.items - a.items || a.source.localeCompare(b.source));
}

function summarize<M extends EventMention>(group: EventGroup<M>, items: MatchedItem<M>[], one8: boolean): BrandEvent<M> {
  const counts: LeadCounts = { kohli: 0, brand: 0, unclear: 0 };
  const direct: LeadCounts = { kohli: 0, brand: 0, unclear: 0 };
  for (const { lead, related } of items) {
    counts[lead]++;
    if (!related) direct[lead]++;
  }
  const sourceRows = eventSourceBreakdown(items);
  const interactions = sourceRows.reduce((total, { interactions: { likes, comments, shares } }) =>
    total + (likes ?? 0) + (comments ?? 0) + (shares ?? 0), 0);
  const half = (direct.kohli + direct.brand + direct.unclear) / 2;
  return {
    id: group.id, title: group.title, items, counts, sources: sourceRows, interactions, one8,
    firstPublished: items.at(-1)!.mention.publishedAt, lastPublished: items[0].mention.publishedAt,
    lead: !one8 || half === 0 ? null : direct.kohli > half ? 'kohli' : direct.brand > half ? 'brand' : 'unclear',
  };
}

export function groupBrandEvents<M extends EventMention>(input: EventCoverageItem<M>[], {
  one8 = false, visibleIds, subjectTerms = [],
}: { one8?: boolean; visibleIds?: ReadonlySet<number>; subjectTerms?: string[] } = {}): BrandEvent<M>[] {
  const groups: EventGroup<M>[] = [];
  const subjectWords = new Set(subjectTerms.flatMap((term) => signature(term)));
  const dateOrder = (a: EventCoverageItem, b: EventCoverageItem) => b.mention.publishedAt.getTime() - a.mention.publishedAt.getTime() || b.mention.id - a.mention.id;
  const visible = (candidate: EventCoverageItem) => !visibleIds || visibleIds.has(candidate.mention.id);
  const unique = coverageDuplicates(input).flatMap((copies) => {
    const review = latestCoverageReview(copies);
    if (review?.decision === 'excluded') return [];
    const entry = copies.find((item) => visible(item) && item.owned)
      ?? copies.find((item) => visible(item) && !isNewsWrapper(item.mention.url))
      ?? copies.find(visible) ?? copies[0];
    return [{ ...entry, review }];
  });
  const candidates = unique.map((item) => {
    const { mention } = item;
    const title = mention.kind === 'article' ? headline(item) : headline(item).replace(/https?:\/\/\S+/gi, '').trim();
    const text = `${title} ${mention.content}`;
    const words = signature(title, subjectWords);
    return {
      item: { ...item, lead: one8 && mention.kind === 'post' ? socialLead(text) : item.lead, related: false },
      title, words, identifiers: words.filter((word) => word.length > 2 && !eventAction.test(word)),
      named: item.eventName ?? (one8 ? namedEvent(text) : undefined),
      action: eventAction.test(title) || (mention.kind === 'article' && eventAction.test(mention.content)),
      url: coverageUrl(mention.url),
      citedLinks: (mention.content.match(/https?:\/\/[^\s<>()]+/g) ?? [])
        .map((url) => url.replace(/[.,!?;]+$/, ''))
        .map(coverageUrl).filter((url): url is string => url !== null),
    };
  });
  // Prefer articles as event titles, then allow a named or concrete social announcement to start an event.
  const anchors = candidates.filter(({ item, action, named, identifiers }) =>
    named || (action && (item.mention.kind === 'article' || identifiers.length >= 2)));
  anchors.sort((a, b) => Number(b.item.mention.kind === 'article') - Number(a.item.mention.kind === 'article')
    || dateOrder(a.item, b.item));
  const anchorIds = new Set(anchors.map(({ item }) => item.mention.id));

  for (const candidate of [...anchors, ...candidates.filter(({ item }) => !anchorIds.has(item.mention.id))]) {
    const { item, title, words, identifiers, named, url, citedLinks } = candidate;
    const { mention } = item;
    const near = (group: EventGroup<M>) => Math.abs(group.anchor.getTime() - mention.publishedAt.getTime()) <= storyWindow;
    const matched = groups.find((group) => named && group.named === named && near(group))
      ?? groups.find((group) => near(group) && !(named && group.named && named !== group.named)
        && (Boolean(mention.storyId && mention.storyId === group.storyId)
          || citedLinks.some((link) => group.articleLinks.has(link))
          || (words.length > 0 && words.join(' ') === group.words.join(' '))
          || similar(words, group.words)
          || (identifiers.length >= 2 && group.identifiers.length >= 2
            && identifiers.every((word) => group.identifiers.includes(word))
            && identifiers.length / group.identifiers.length >= 0.75)));
    if (matched) {
      matched.items.push(item);
      if (url && mention.kind === 'article') matched.articleLinks.add(url);
      if (named) {
        matched.named = named;
        matched.title = named;
      }
    } else if (anchorIds.has(mention.id)) {
      groups.push({
        id: mention.id, title: named || title.replace(/\s+/g, ' ').slice(0, 135) || 'Event coverage',
        named, words, identifiers, items: [item], anchor: mention.publishedAt, storyId: mention.storyId,
        articleLinks: new Set(url && mention.kind === 'article' ? [url] : []),
      });
    } else if (one8 && mention.kind === 'post' && seamSignature.test(mention.content)) {
      groups.find((group) => group.named === seamDrop && near(group))?.items.push({ ...item, related: true });
    }
  }

  return groups.flatMap((group) => {
    const items = group.items.filter(({ mention }) => !visibleIds || visibleIds.has(mention.id)).sort(dateOrder);
    return items.length ? [summarize(group, items, one8)] : [];
  }).sort((a, b) => b.lastPublished.getTime() - a.lastPublished.getTime() || b.id - a.id);
}
