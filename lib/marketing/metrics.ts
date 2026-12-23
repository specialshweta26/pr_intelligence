// Every sum of the marketing workspace. Money is in whole minor units (paise), so nothing is lost to rounding.
// A missing input gives null, never zero: "we do not know" and "none" lead to different decisions.

/** Change it whenever a formula changes, so an old figure still says how it was worked out. */
export const CALC_VERSION = 'marketing-1';

type Maybe = number | null;
const known = (...values: (Maybe | undefined)[]) => values.every((value) => typeof value === 'number' && Number.isFinite(value));

/** Units that can still be promised. Give raw stock here: a source that has already taken reservations off must pass 0 for them. */
export function availableToPromise({ onHand, reserved, blocked, safety }: { onHand: Maybe; reserved: Maybe; blocked: Maybe; safety: Maybe }): Maybe {
  return known(onHand, reserved, blocked, safety) ? onHand! - reserved! - blocked! - safety! : null;
}

/** Weeks the stock lasts at today's speed. Null without sales: that is a product to look at, not one that lasts for ever. */
export const weeksOfCover = (units: Maybe, weekly: Maybe): Maybe => known(units, weekly) && weekly! > 0 ? Math.max(0, units!) / weekly! : null;

/** Units above what the target number of weeks needs. */
export const excessUnits = (units: Maybe, weekly: Maybe, targetWeeks: number): Maybe => known(units, weekly) && weekly! > 0 ? Math.max(0, Math.round(units! - targetWeeks * weekly!)) : null;

/** Attributed net sales for each rupee spent. Null when nothing was spent. */
export const roas = (revenue: Maybe, spend: Maybe): Maybe => known(revenue, spend) && spend! > 0 ? revenue! / spend! : null;

export type UnitCosts = { /** Price the customer sees, tax included. */ price: number; /** Cost of goods. */ cost: Maybe; /** Delivery, payment and packing for one unit. */ variable: Maybe; /** Tax inside the price. */ taxPct: Maybe };
/** What one unit leaves after discount, tax, cost of goods and variable costs, each taken off once. */
export function unitContribution({ price, cost, variable, taxPct }: UnitCosts, discountPct: number) {
  const pays = Math.round(price * (100 - discountPct) / 100);
  const net = taxPct === null ? null : Math.round(pays * 100 / (100 + taxPct));
  const contribution = known(net, cost, variable) ? net! - cost! - variable! : null;
  return { pays, net, contribution, marginPct: contribution !== null && net! > 0 ? contribution / net! * 100 : null };
}

/** The largest whole discount that keeps the margin floor, or null when costs are missing or no discount does. */
export function largestDiscount(costs: UnitCosts, floorPct: number): Maybe {
  for (let discount = 90; discount >= 0; discount--) {
    const { marginPct } = unitContribution(costs, discount);
    if (marginPct === null) return null;
    if (marginPct >= floorPct) return discount;
  }
  return null;
}

/** Orders the campaign must add to earn back its cost. */
export const breakEven = (cost: number, contribution: Maybe): Maybe => contribution !== null && contribution > 0 ? Math.ceil(cost / contribution) : null;

export type Arm = { assigned: number; buyers: number; /** Contribution of the group after refunds. */ contribution: Maybe };
/**
 * What the campaign added, against the people held back. Everyone assigned counts, also those the message never reached,
 * because leaving them out would compare keen people with everyone.
 */
export function incremental(treatment: Arm, holdout: Arm, cost: Maybe) {
  if (!treatment.assigned || !holdout.assigned) return null;
  const [rate, base] = [treatment.buyers / treatment.assigned, holdout.buyers / holdout.assigned];
  // Multiply before dividing: 24 − 16 for each of 9,000 people must come out as a whole amount.
  const gained = known(treatment.contribution, holdout.contribution) ? Math.round(treatment.contribution! - holdout.contribution! * treatment.assigned / holdout.assigned) : null;
  return {
    rate, base, points: (rate - base) * 100, extraBuyers: Math.round(treatment.buyers - holdout.buyers * treatment.assigned / holdout.assigned),
    contribution: gained, net: gained !== null && cost !== null ? gained - cost : null,
  };
}

export type SaleRecord = { source: string; id: string; order: string; kind: 'order' | 'posting' | 'refund'; /** Net of tax. */ net: number; units: number; /** Units of a refund that went back to stock. */ restocked?: number };
/**
 * One sale for each order, however often it was sent and whoever sent it. The shop's own order wins over the matching
 * posting of the sales system. Each refund is taken off once. A refund without its order is set aside, not guessed.
 */
export function reconcile(records: SaleRecord[]) {
  const unique = [...new Map(records.map((record) => [`${record.source}:${record.id}`, record])).values()];
  const orders = new Map<string, { order: string; net: number; units: number; refunded: number; restocked: number }>();
  for (const kind of ['order', 'posting'] as const) for (const record of unique) if (record.kind === kind && !orders.has(record.order)) orders.set(record.order, { order: record.order, net: record.net, units: record.units, refunded: 0, restocked: 0 });
  const unmatched: SaleRecord[] = [];
  let refunds = 0;
  for (const record of unique) {
    if (record.kind !== 'refund') continue;
    const sale = orders.get(record.order);
    if (!sale) { unmatched.push(record); continue; }
    refunds++;
    sale.refunded = Math.min(sale.net, sale.refunded + Math.abs(record.net));
    sale.restocked = Math.min(sale.units, sale.restocked + (record.restocked ?? 0));
  }
  return { sales: [...orders.values()], refunds, repeated: records.length - unique.length, unmatched };
}

/** Contribution of reconciled sales. Goods that went back to stock are no longer a cost; delivery was paid all the same. */
export const contributionOf = (sales: ReturnType<typeof reconcile>['sales'], { cost, variable }: Pick<UnitCosts, 'cost' | 'variable'>): Maybe => cost === null || variable === null ? null
  : sales.reduce((all, { net, refunded, units, restocked }) => all + net - refunded - (units - restocked) * cost - units * variable, 0);

/** Share an order between campaigns. The shares of one order never add up to more than 1; an order nobody can trace gives none. */
export function shareOrder(campaigns: string[]): Map<string, number> {
  const unique = [...new Set(campaigns.filter(Boolean))];
  return new Map(unique.map((campaign) => [campaign, 1 / unique.length]));
}

/** Small groups are not shown as a number, because a few people could be recognised. */
export const SMALLEST_GROUP = 50;
export const hideSmall = (count: number) => count > 0 && count < SMALLEST_GROUP ? `Fewer than ${SMALLEST_GROUP}` : count.toLocaleString('en-IN');

export const rupees = (minor: Maybe, currency = 'INR') => minor === null ? '—' : new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: minor % 100 ? 2 : 0 }).format(minor / 100);
/** "1,20,000.50" as paise, or null when it is no amount. */
export function toMinor(text: string): Maybe {
  const clean = text.replace(/[₹,\s]/g, '');
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(clean)) return null;
  const [whole, part = ''] = clean.split('.');
  return Number(whole) * 100 + Number(part.padEnd(2, '0'));
}
