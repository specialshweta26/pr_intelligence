import { availableToPromise, breakEven, excessUnits, largestDiscount, rupees, unitContribution, weeksOfCover, type UnitCosts } from './metrics';

/** Mentions of the product in the last 28 days and the 28 before. `before` is null when those days were not collected, so nothing can be compared. */
export type Talk = { now: number; before: number | null; by?: { kind: string; platform: string; count: number }[] };
export type Sizes = 'full' | 'gaps' | 'none';
/** A product as the stock and sales system describes it. Null means the source does not say. */
export type Product = {
  article: string; name: string; category: string; image: string | null;
  price: number; cost: number | null;
  /** Stock left after everything the source takes off. The parts are kept when the source gives them. */
  onHand: number | null; reserved: number | null; blocked: number | null;
  weekly: number | null; sizes: Sizes | null; restricted: boolean; returnPct: number | null;
  talk?: Talk;
  asOf: string; notes?: string[];
  /** The colours and sizes added together in it. Left out when the source has one row for the product. */
  versions?: { articles: string[]; /** Versions with under a week of stock, and what they sell a week. */ nearlyOut: number; nearlyOutWeekly: number };
};
/** Whether a code is this product or one of its colours and sizes. Campaigns saved for a single size keep that size's code. */
export const holds = (product: Product, article: string) => product.article === article || Boolean(product.versions?.articles.includes(article));
/** What tells two products with one name apart. */
export const codeOf = ({ article, versions }: Product) => versions ? `${versions.articles.length} colours and sizes` : article;

const total = (values: (number | null)[]) => values.some((value) => value === null) ? null : values.reduce<number>((sum, value) => sum + value!, 0);
/** The average of the known values, by units sold. Versions without sales have no known cost, and hardly weigh. */
function average(rows: Product[], key: 'cost' | 'returnPct') {
  const known = rows.filter((row) => row[key] !== null);
  const sold = known.reduce((sum, { weekly }) => sum + Math.max(0, weekly ?? 0), 0);
  return known.length ? known.reduce((sum, row) => sum + row[key]! * (sold ? Math.max(0, row.weekly ?? 0) / sold : 1 / known.length), 0) : null;
}
/**
 * One product for each name and price. Sales & Stock keeps a row for each colour, and for some brands for each size too. A campaign promises
 * one price, so colours with another price stay apart.
 */
export function groupProducts(rows: Product[]): Product[] {
  return [...Map.groupBy(rows, ({ name, price }) => `${price}|${name}`).values()].map((group) => {
    if (group.length === 1) return group[0];
    const sorted = group.toSorted((a, b) => a.article.localeCompare(b.article));
    const best = group.toSorted((a, b) => (b.weekly ?? 0) - (a.weekly ?? 0) || (b.onHand ?? 0) - (a.onHand ?? 0));
    const low = group.filter(({ onHand, reserved, blocked, weekly }) => (weekly ?? 0) > 0 && onHand !== null && onHand - (reserved ?? 0) - (blocked ?? 0) < weekly!);
    const cost = average(group, 'cost');
    return { ...sorted[0], category: best[0].category, image: best.find(({ image }) => image)?.image ?? null, cost: cost === null ? null : Math.round(cost), returnPct: average(group, 'returnPct'),
      onHand: total(group.map(({ onHand }) => onHand)), reserved: total(group.map(({ reserved }) => reserved)), blocked: total(group.map(({ blocked }) => blocked)), weekly: total(group.map(({ weekly }) => weekly)),
      restricted: group.some(({ restricted }) => restricted), asOf: group.map(({ asOf }) => asOf).toSorted()[0],
      versions: { articles: sorted.map(({ article }) => article), nearlyOut: low.length, nearlyOutWeekly: low.reduce((sum, { weekly }) => sum + weekly!, 0) } };
  });
}
export type Rules = { targetWeeks: number; marginFloor: number; safety: number; variable: number | null; taxPct: number | null; staleHours: number };
export const DEFAULT_RULES: Rules = { targetWeeks: 6, marginFloor: 30, safety: 50, variable: null, taxPct: null, staleHours: 48 };

export const costsOf = (product: Product, rules: Rules): UnitCosts => ({ price: product.price, cost: product.cost, variable: rules.variable, taxPct: rules.taxPct });
export const isStale = (asOf: string, staleHours: number, now: Date) => !(Date.parse(asOf) > now.getTime() - staleHours * 3_600_000);
const rising = (talk: Product['talk']) => Boolean(talk && talk.before !== null && talk.now >= 10 && talk.now >= talk.before * 1.5);

/** Whether a product may be promoted, why or why not, and the figures behind it. Rules that exclude come before any ranking. */
export function screen(product: Product, rules: Rules, now: Date) {
  const available = availableToPromise({ ...product, safety: rules.safety });
  const cover = weeksOfCover(available, product.weekly);
  const excess = excessUnits(available, product.weekly, rules.targetWeeks);
  const full = unitContribution(costsOf(product, rules), 0);
  const maxDiscount = largestDiscount(costsOf(product, rules), rules.marginFloor);
  const excluded: string[] = [];
  const unknown: string[] = [];
  if (product.restricted) excluded.push('It is marked as not to be promoted.');
  if (isStale(product.asOf, rules.staleHours, now)) excluded.push(`Its stock figure is older than ${rules.staleHours} hours.`);
  if (available === null) excluded.push('Its stock is not known.');
  else if (available <= 0) excluded.push('Nothing is left to sell after safety stock.');
  if (product.sizes === 'gaps') excluded.push('Core sizes are missing, so many visitors could not buy it.');
  if (product.sizes === 'none') excluded.push('No size is in stock.');
  if (full.marginPct !== null && full.marginPct < rules.marginFloor) excluded.push(`Even at full price it earns ${full.marginPct.toFixed(0)}%, under the ${rules.marginFloor}% floor.`);
  if (product.weekly !== null && product.weekly <= 0) excluded.push('It has no sales in the last four weeks, so its speed is unknown. Someone should look at it first.');
  // Plenty of stock in total helps nobody when the sizes people buy are gone.
  if (product.versions && (product.weekly ?? 0) > 0 && product.versions.nearlyOutWeekly >= product.weekly! / 2) excluded.push(`The colours and sizes behind ${Math.round(100 * product.versions.nearlyOutWeekly / product.weekly!)}% of its sales have under a week of stock. Restock them first.`);
  if (product.sizes === null) unknown.push('core sizes');
  if (product.cost === null) unknown.push('cost of goods');
  if (rules.taxPct === null) unknown.push('tax rate');
  if (rules.variable === null) unknown.push('delivery and payment cost');
  if (product.weekly === null) unknown.push('weekly sales');
  const reasons: string[] = [];
  if (excess) reasons.push(`${excess.toLocaleString('en-IN')} units more than ${rules.targetWeeks} weeks of sales need.`);
  if (rising(product.talk)) reasons.push(`People talk about it more: ${product.talk!.now} mentions in 28 days, ${product.talk!.before} in the 28 before.`);
  if (!excluded.length && !reasons.length) excluded.push(`It sells at a healthy speed (${cover === null ? 'cover unknown' : `${cover.toFixed(1)} weeks of stock`})${product.talk?.before === null ? '' : ' and talk about it is not rising'}, so a campaign would add little.`);
  return { product, available, cover, excess, full, maxDiscount, excluded, unknown, reasons,
    /** Used only to order the list: the extra stock at full price. */
    weight: (excess ?? 0) * product.price };
}
export type Screened = ReturnType<typeof screen>;
export function rankProducts(products: Product[], rules: Rules, now: Date) {
  const all = products.map((product) => screen(product, rules, now));
  return { ready: all.filter(({ excluded }) => !excluded.length).toSorted((a, b) => b.weight - a.weight || (b.product.talk?.now ?? 0) - (a.product.talk?.now ?? 0)), out: all.filter(({ excluded }) => excluded.length) };
}

export type Issue = { blocks: boolean; text: string };
/** Whether the offer can be paid for and filled from stock. */
export function checkOffer(product: Product, rules: Rules, { discountPct, units, budget }: { discountPct: number; units: number | null; budget: number }, now: Date) {
  const screened = screen(product, rules, now);
  const unit = unitContribution(costsOf(product, rules), discountPct);
  const issues: Issue[] = screened.excluded.filter((text) => !text.startsWith('It sells at a healthy')).map((text) => ({ blocks: true, text }));
  if (unit.marginPct === null) issues.push({ blocks: true, text: `The margin cannot be worked out: ${screened.unknown.filter((what) => what !== 'core sizes' && what !== 'weekly sales').join(', ') || 'a cost'} is missing.` });
  else if (unit.marginPct < rules.marginFloor) issues.push({ blocks: true, text: `At ${discountPct}% off it earns ${unit.marginPct.toFixed(1)}%, under the ${rules.marginFloor}% floor. ${screened.maxDiscount === null ? 'No discount keeps the floor.' : `The most you can give is ${screened.maxDiscount}%.`}` });
  if (units !== null && screened.available !== null && units > screened.available) issues.push({ blocks: true, text: `You aim to sell ${units.toLocaleString('en-IN')} units but ${Math.max(0, screened.available).toLocaleString('en-IN')} can be promised.` });
  if (screened.unknown.includes('core sizes')) issues.push({ blocks: false, text: 'The source does not say whether core sizes are in stock. Check it before you approve.' });
  const needed = breakEven(budget, unit.contribution);
  if (needed !== null && screened.available !== null && needed > screened.available) issues.push({ blocks: true, text: `It would take ${needed.toLocaleString('en-IN')} extra sales to earn back ${rupees(budget)}, more than the stock.` });
  return { ...screened, unit, needed, issues };
}
