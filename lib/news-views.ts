import { publicationName } from '@/lib/pr-intelligence';
import { fold } from '@/lib/query-plan';

// Views of one news article, from the size of the outlet that published it. A site's pageviews are shared by
// every article it publishes, so one article gets its share of them, not all of them.

/** Used when an outlet has no figure for pages per visit. Measurement sites put most news sites near 2. */
export const DEFAULT_PAGES_PER_VISIT = 2;
/** Used for an article whose outlet, and whose tier, has no figures. */
export const FLAT_NEWS_VIEWS = 5_000;

export type OutletFigures = { key: string; tier: number | null; audience: number | null; pagesPerVisit: number | null; indiaShare: number | null; articlesPerMonth: number | null };
export type NewsBasis = 'outlet' | 'tier' | 'flat';

/** Monthly visits, kept to India when the share is known, × pages per visit ÷ articles a month. Bounced visits stay: for news the page read is usually the article. */
export function articleViews({ audience, pagesPerVisit, indiaShare, articlesPerMonth }: OutletFigures) {
  if (!audience || !articlesPerMonth) return null;
  return audience * (indiaShare ?? 100) / 100 * (pagesPerVisit ?? DEFAULT_PAGES_PER_VISIT) / articlesPerMonth;
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/** Views per article for every outlet: its own figures, else the median of measured outlets in its tier, else the flat number. */
export function newsViewTable(outlets: OutletFigures[]) {
  const measured = new Map(outlets.flatMap((outlet) => { const views = articleViews(outlet); return views === null ? [] : [[outlet.key, views] as const]; }));
  const tiers = new Map<number, number>();
  for (const tier of new Set(outlets.flatMap(({ tier }) => tier ?? []))) {
    const values = outlets.filter((outlet) => outlet.tier === tier && measured.has(outlet.key)).map(({ key }) => measured.get(key)!);
    if (values.length) tiers.set(tier, median(values));
  }
  const tierOf = new Map(outlets.map(({ key, tier }) => [key, tier]));
  return {
    tiers,
    viewsFor(key: string): { views: number; basis: NewsBasis } {
      const own = measured.get(key);
      if (own !== undefined) return { views: own, basis: 'outlet' };
      const tier = tierOf.get(key);
      const typical = tier ? tiers.get(tier) : undefined;
      return typical !== undefined ? { views: typical, basis: 'tier' } : { views: FLAT_NEWS_VIEWS, basis: 'flat' };
    },
  };
}

export const outletKey = (mention: Parameters<typeof publicationName>[0]) => fold(publicationName(mention));
