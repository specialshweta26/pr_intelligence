import type { Product } from './products';

// Whether a product sold better during its campaign than similar products that had none. A fixed rule on counted sales, not a proof.

/** Where the sales read for a campaign are kept. */
export const effectKey = (planId: number) => `marketing_effect:${planId}`;

/** Units of each article before, during and after the campaign. A missing article sold nothing. */
export type UnitSales = Record<string, [before: number, during: number, after: number]>;
/** The day with the most sales of the brand in each span, and its share of that span. */
export type Peak = { day: string; share: number };
export type Similar = { name: string; price: number; before: number; during: number };
export type Verdict = 'few' | 'batch' | 'better' | 'same' | 'worse';
export type Effect = { before: number; during: number; after: number | null; similar: Similar[]; /** Sales during and after as a share of those before, for the middle one of the similar products. */ typical: number | null; typicalAfter: number | null;
  /** What the product would have sold had it moved like the similar ones. */ expected: number | null; extra: number | null; /** How many of the similar products grew less. */ beaten: number; verdict: Verdict };

export const LEAST = { product: 20, similar: 8, each: 10 };
const MOST_SIMILAR = 10;
const codes = ({ article, versions }: Product) => versions?.articles ?? [article];
const add = (sales: UnitSales, articles: string[], span: 0 | 1 | 2) => articles.reduce((sum, article) => sum + (sales[article]?.[span] ?? 0), 0);

/**
 * The product against up to ten others of its category, at half to twice its price, that sold most like it before the campaign.
 * `busy` names products with a campaign of their own in the same days. They are left out, as are other prices of the same product.
 */
export function effectOf({ product, products, sales, busy, peaks, days, hasAfter }: { product: Pick<Product, 'name' | 'price' | 'category'> & { articles: string[] }; products: Product[]; sales: UnitSales; busy: string[]; peaks: Peak[]; days: number; hasAfter: boolean }): Effect {
  const [before, during, after] = [0, 1, 2].map((span) => add(sales, product.articles, span as 0 | 1 | 2));
  const distance = (units: number) => Math.abs(Math.log(units / Math.max(1, before)));
  const similar = products.filter(({ name, category, price, restricted }) => name !== product.name && !busy.includes(name) && !restricted && category === product.category && price >= product.price / 2 && price <= product.price * 2)
    .map((other) => ({ name: other.name, price: other.price, before: add(sales, codes(other), 0), during: add(sales, codes(other), 1), after: add(sales, codes(other), 2) }))
    .filter((other) => other.before >= LEAST.each).toSorted((a, b) => distance(a.before) - distance(b.before) || a.name.localeCompare(b.name)).slice(0, MOST_SIMILAR);
  // The middle one, so that a product that ran out or had a rush cannot move the yardstick.
  const middle = (key: 'during' | 'after') => { const list = similar.map((other) => other[key] / other.before).toSorted((a, b) => a - b); const half = Math.floor(list.length / 2); return !list.length ? null : list.length % 2 ? list[half] : (list[half - 1] + list[half]) / 2; };
  const typical = middle('during');
  const enough = before >= LEAST.product && similar.length >= LEAST.similar;
  const expected = enough ? before * typical! : null;
  const beaten = similar.filter((other) => other.during / other.before < during / Math.max(1, before)).length;
  // In a week or more no single day should hold most sales. When one does, orders were probably recorded together.
  const batch = days >= 7 && peaks.some(({ share }) => share > 0.5);
  const verdict = expected === null ? 'few' : batch ? 'batch'
    // It has to beat every similar product, and by a margin. On real sales of products without a campaign that still happened to about 1 in 10.
    : beaten === similar.length && during >= expected * 1.25 ? 'better' : beaten === 0 && during <= expected / 1.25 ? 'worse' : 'same';
  return { before, during, after: hasAfter ? after : null, similar: similar.map(({ name, price, before: was, during: is }) => ({ name, price, before: was, during: is })), typical, typicalAfter: hasAfter ? middle('after') : null,
    expected, extra: expected === null ? null : Math.round(during - expected), beaten, verdict };
}
