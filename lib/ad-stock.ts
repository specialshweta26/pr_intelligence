import type { Style } from '@/lib/week';

// Which products the running ads promote, and whether there is stock behind them. Meta does not name the product of an ad, so it is read from the
// names people gave the ad, its ad set and its campaign. An ad that names none is left unchecked, never guessed.

type Ad = { id: string; name: string; adset: string; campaign: string; status: string | null; spend: number; url: string | null };
const squeeze = (text: string) => text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '').replace(/18/g, 'xviii');
const isNumber = (word: string) => /^(?:\d+|[ivxl]+)$/i.test(word);

/** Finds product names in ad names, however they are joined: “Wave18_Signature”, “CalmEdge” and “Hat(175)” all count. */
export function productFinder(names: string[]) {
  const all = [...new Set(names)].filter((name) => /\s/.test(name.trim()) && squeeze(name).length >= 6);
  const full = new Map(all.map((name) => [squeeze(name), name]));
  // People also leave the number out, “Wave Signature”. That counts when no other product has the same short name.
  const short = all.flatMap((name) => { const words = name.split(/\s+/); const rest = words.filter((word) => !isNumber(word)); return rest.length >= 2 && rest.length < words.length ? [[squeeze(rest.join('')), name] as const] : []; });
  const taken = Map.groupBy(short, ([key]) => key);
  const keys = [...full, ...short.filter(([key]) => !full.has(key) && taken.get(key)!.length === 1)].toSorted((a, b) => b[0].length - a[0].length);
  const inside = (text: string) => {
    const found = new Set<string>();
    // “Wave18_OG/Signature” names two products, so it is read once with each side of the slash.
    for (const reading of new Set([text, text.replace(/([\p{L}\d]+)\/([\p{L}\d]+)/gu, '$1'), text.replace(/([\p{L}\d]+)\/([\p{L}\d]+)/gu, '$2')])) {
      let left = squeeze(reading);
      // The longest name first, and what it covers is used up: “25 Hour Tracks” is not also “25 Hour”.
      for (const [key, name] of keys) if (left.includes(key)) { found.add(name); left = left.replaceAll(key, '|'); }
    }
    return [...found];
  };
  // The ad itself knows best. Its ad set and campaign are asked only when it names nothing.
  return ({ name, adset, campaign }: Pick<Ad, 'name' | 'adset' | 'campaign'>) => [name, adset, campaign].map(inside).find((found) => found.length) ?? [];
}

/** Under two weeks of stock is too little to keep advertising: new stock seldom arrives sooner. */
export const LOW_WEEKS = 2;
export type LowReason = 'out' | 'weeks' | 'sizes';
/** Why a product should not be advertised now, or null. Unknown stock gives no reason. */
export function lowReason({ stock, cover, weekly, low }: Pick<Style, 'stock' | 'cover' | 'weekly' | 'low'>): LowReason | null {
  if (stock === null) return null;
  if (stock <= 0) return 'out';
  if (cover !== null && cover < LOW_WEEKS) return 'weeks';
  return weekly > 0 && low.weekly >= weekly / 2 ? 'sizes' : null;
}

export type AdStock = { running: number; /** Spend of the running ads, and the part of it whose product is known and has a stock figure. */ spend: number; checked: number;
  low: { style: Style; reason: LowReason; spend: number; ads: Ad[] }[]; instead: Style[] };
/** Running ads against stock. An ad that names two products counts for both. */
export function adStockOf(ads: Ad[], styles: Style[]): AdStock {
  const running = ads.filter(({ status, spend }) => status === 'ACTIVE' && spend > 0);
  const find = productFinder(styles.map(({ name }) => name));
  const byName = new Map(styles.map((style) => [style.name, style]));
  const found = running.map((ad) => ({ ad, names: find(ad) }));
  const known = found.filter(({ names }) => names.some((name) => byName.get(name)!.stock !== null));
  const groups = Map.groupBy(found.flatMap(({ ad, names }) => names.map((name) => ({ ad, name }))), ({ name }) => name);
  const sum = (list: Ad[]) => list.reduce((all, { spend }) => all + spend, 0);
  const low = [...groups].flatMap(([name, group]) => { const style = byName.get(name)!; const reason = lowReason(style); 
    // Ads that collect sign-ups for the next delivery run because the product is out.
    const own = group.map(({ ad }) => ad).filter(({ name: title, adset, campaign }) => !/notify/i.test(`${title} ${adset} ${campaign}`));
    return reason && own.length ? [{ style, reason, spend: sum(own), ads: own.toSorted((a, b) => b.spend - a.spend) }] : []; })
    .toSorted((a, b) => b.spend - a.spend);
  const instead = styles.filter((style) => style.excess > 0 && !groups.has(style.name) && !lowReason(style)).toSorted((a, b) => b.excess * b.price - a.excess * a.price).slice(0, 3);
  return { running: running.length, spend: sum(running), checked: sum(known.map(({ ad }) => ad)), low, instead };
}

const count = (value: number) => Math.round(value).toLocaleString('en-IN');
/** The reason in words. */
export function lowText({ style, reason }: { style: Style; reason: LowReason }) {
  if (reason === 'out') return 'It is sold out.';
  if (reason === 'weeks') return `It has ${count(style.stock!)} left and sells about ${count(style.weekly)} a week, so stock lasts ${style.cover!.toFixed(1)} weeks.`;
  return `The colours and sizes behind ${Math.round(100 * style.low.weekly / style.weekly)}% of its sales have under a week of stock.`;
}
