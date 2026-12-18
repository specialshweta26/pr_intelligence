import { publicationName } from '@/lib/pr-intelligence';
import { fold } from '@/lib/query-plan';

// Potential reach of one news article: the people who visit its outlet in a month. It counts everyone on the
// site, not only those who read the article, so it is a ceiling and is shown as a range.

/** Similarweb's benchmark for news sites: each visitor comes 3.7 to 5.4 times a month. More visits each means fewer people. */
export const VISITS_PER_VISITOR = { low: 5.4, high: 3.7 } as const;
/** Used for an article whose outlet, and whose tier, has no figures. */
export const FLAT_NEWS_VIEWS = 5_000;

export type OutletFigures = { key: string; tier: number | null; audience: number | null; indiaShare: number | null; uniqueVisitors: number | null };
export type NewsBasis = 'outlet' | 'tier' | 'flat';
export type Reach = { low: number; high: number };

/** Unique monthly visitors, kept to India when the share is known. A measured figure wins over visits ÷ the benchmark. */
export function potentialReach({ audience, indiaShare, uniqueVisitors }: OutletFigures): Reach | null {
  const share = (indiaShare ?? 100) / 100;
  if (uniqueVisitors) return { low: uniqueVisitors * share, high: uniqueVisitors * share };
  if (!audience) return null;
  return { low: audience * share / VISITS_PER_VISITOR.low, high: audience * share / VISITS_PER_VISITOR.high };
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/** Reach for every outlet: its own figures, else the median of measured outlets in its tier, else the flat number. */
export function newsReachTable(outlets: OutletFigures[]) {
  const measured = new Map(outlets.flatMap((outlet) => { const reach = potentialReach(outlet); return reach ? [[outlet.key, reach] as const] : []; }));
  const tiers = new Map<number, Reach>();
  for (const tier of new Set(outlets.flatMap(({ tier }) => tier ?? []))) {
    const values = outlets.filter((outlet) => outlet.tier === tier && measured.has(outlet.key)).map(({ key }) => measured.get(key)!);
    if (values.length) tiers.set(tier, { low: median(values.map(({ low }) => low)), high: median(values.map(({ high }) => high)) });
  }
  const tierOf = new Map(outlets.map(({ key, tier }) => [key, tier]));
  return {
    tiers,
    reachFor(key: string): Reach & { basis: NewsBasis } {
      const own = measured.get(key);
      if (own) return { ...own, basis: 'outlet' };
      const tier = tierOf.get(key);
      const typical = tier ? tiers.get(tier) : undefined;
      return typical ? { ...typical, basis: 'tier' } : { low: FLAT_NEWS_VIEWS, high: FLAT_NEWS_VIEWS, basis: 'flat' };
    },
  };
}

export const outletKey = (mention: Parameters<typeof publicationName>[0]) => fold(publicationName(mention));

/** Similarweb prints visit duration as “00:04:12”; “4:12” and plain seconds are read too. */
export function readDuration(text: string): number | null {
  const parts = text.trim().split(':');
  if (!parts.length || parts.length > 3 || parts.some((part) => !/^\d{1,5}$/.test(part))) return null;
  const seconds = parts.reduce((total, part) => total * 60 + Number(part), 0);
  return seconds > 0 && seconds <= 86_400 ? seconds : null;
}

export const showDuration = (seconds: number) =>
  [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map((n) => String(n).padStart(2, '0')).join(':');

/**
 * What an outlet's traffic figures mean, worked out step by step. Only the unique visitors feed earned media
 * value; the rest is context. A bounce is a one-page visit, so each bounced visit is one pageview.
 */
export function trafficBreakdown({ audience, pagesPerVisit, bounceRate, uniqueVisitors }: { audience: number | null; pagesPerVisit: number | null; bounceRate: number | null; uniqueVisitors: number | null }) {
  if (!audience) return null;
  const pageviews = pagesPerVisit ? audience * pagesPerVisit : null;
  const bounced = bounceRate !== null ? audience * bounceRate / 100 : null;
  const engaged = bounced !== null ? audience - bounced : null;
  const engagedPageviews = pageviews !== null && bounced !== null ? pageviews - bounced : null;
  return {
    visits: audience, pageviews, bounced, engaged, engagedPageviews,
    pagesPerEngagedVisit: engagedPageviews !== null && engaged ? engagedPageviews / engaged : null,
    visitors: uniqueVisitors ? { low: uniqueVisitors, high: uniqueVisitors, measured: true }
      : { low: audience / VISITS_PER_VISITOR.low, high: audience / VISITS_PER_VISITOR.high, measured: false },
  };
}
