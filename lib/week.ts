import { lowText, type AdStock } from '@/lib/ad-stock';
import type { Attribution, Group } from '@/lib/attribution';
import { availableToPromise } from '@/lib/marketing/metrics';
import { isStale, type Product } from '@/lib/marketing/products';

const DAY = 86_400_000;
const shift = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
export type Week = { start: string; end: string; previousStart: string; previousEnd: string; latest: boolean; earlier: string; later: string | null };

/** Seven whole days, the last one being `asked` or yesterday. Today is never in it, because half a day looks like a fall. */
export function weekOf(today: string, asked?: string): Week {
  const newest = shift(today, -1);
  const valid = asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) && Number.isFinite(Date.parse(`${asked}T00:00:00Z`)) && shift(asked, 0) === asked && asked >= shift(today, -365) && asked < newest;
  const end = valid ? asked : newest;
  const later = shift(end, 7);
  return { start: shift(end, -6), end, previousStart: shift(end, -13), previousEnd: shift(end, -7), latest: end === newest, earlier: shift(end, -7), later: end === newest ? null : later > newest ? newest : later };
}

/** Under this many orders a percentage says nothing: from 2 orders to 1,000 is not a trend. */
export const FEW = 10;
/** Change in percent, or null when there is nothing fair to compare with. */
export const changeOf = (now: number, before: number | null, orders = before) => before && orders !== null && orders >= FEW ? Math.round((now / before - 1) * 100) : null;
/** Meta counts a sale after any click or view of an ad, so it can claim sales another visit led to. Null unless its claim is well above the shop's own figure. */
export const overclaim = (claimed: number, paid: number, all: number) => claimed > all ? 'all' as const : paid > 0 && claimed > paid * 1.2 ? 'paid' as const : null;

export type Style = { name: string; versions: number; weekly: number; stock: number | null; cover: number | null; excess: number; price: number; /** Versions with under a week of stock, and what they sell. */ low: { versions: number; weekly: number }; };
/**
 * Products as a customer knows them. Sales & Stock keeps a row for each colour, and for some brands for each size too, so the rows of one
 * name are added together. Rows with an old or unknown stock figure make the stock of that product unknown.
 */
export function stylesOf(products: Product[], { targetWeeks, staleHours }: { targetWeeks: number; staleHours: number }, now: Date): Style[] {
  return [...Map.groupBy(products.filter(({ restricted }) => !restricted), ({ name }) => name)].map(([name, rows]) => {
    const left = rows.map((row) => isStale(row.asOf, staleHours, now) ? null : availableToPromise({ ...row, safety: 0 }));
    const weekly = rows.reduce((sum, row) => sum + Math.max(0, row.weekly ?? 0), 0);
    const stock = left.some((units) => units === null) ? null : left.reduce<number>((sum, units) => sum + Math.max(0, units!), 0);
    const low = rows.filter((row, i) => left[i] !== null && (row.weekly ?? 0) > 0 && Math.max(0, left[i]!) < row.weekly!);
    return { name, versions: rows.length, weekly, stock, cover: stock !== null && weekly > 0 ? stock / weekly : null,
      excess: stock !== null && weekly > 0 ? Math.max(0, Math.round(stock - targetWeeks * weekly)) : 0, price: Math.max(...rows.map(({ price }) => price)),
      low: { versions: low.length, weekly: low.reduce((sum, row) => sum + row.weekly!, 0) } };
  }).toSorted((a, b) => b.weekly - a.weekly || a.name.localeCompare(b.name));
}

export const CHANNELS: Record<Group, string> = { Paid: 'Paid', Organic: 'Organic', Direct: 'Direct', Owned: 'Email and own channels', Unknown: 'Other', none: 'Not traced' };
export type Channel = { group: Group; orders: number; revenue: number; before: number };
/** Orders and their value by the last visit before the order, largest first. */
export function channelsOf(now: Pick<Attribution, 'last'>, before: Pick<Attribution, 'last'>): Channel[] {
  const sum = (report: Pick<Attribution, 'last'>, group: Group, key: 'orders' | 'revenue') => report.last.filter((row) => row.group === group).reduce((all, row) => all + row[key], 0);
  return (Object.keys(CHANNELS) as Group[]).map((group) => ({ group, orders: sum(now, group, 'orders'), revenue: sum(now, group, 'revenue'), before: sum(before, group, 'orders') }))
    .filter(({ orders, before }) => orders || before).toSorted((a, b) => b.revenue - a.revenue);
}

/** Rivals a brand can be compared with. An entry that is only another name of the brand itself is no rival. */
export function rivalsOf(entities: { name: string; keywords: string[]; isOwnBrand: number | boolean }[]) {
  const words = ({ keywords }: { keywords: string[] }) => keywords.map((word) => word.trim().toLowerCase()).filter(Boolean);
  const own = entities.filter(({ isOwnBrand }) => isOwnBrand);
  const mine = own.flatMap(words);
  return { own: own[0] ?? null, rivals: entities.filter((entity) => !entity.isOwnBrand && words(entity).length && !words(entity).every((word) => mine.some((name) => word.includes(name)))) };
}

export type Facts = {
  orders: { now: number; before: number; channels: Channel[] } | null;
  tone: { theme: string; label: string; negative: number; items: number }[];
  due: { id: number; name: string; start: string; status: string }[];
  styles: Style[] | null; targetWeeks: number; /** Names of products that already have a campaign. */ planned: string[];
  ads: { spend: number; value: number; purchases: number; campaigns: { name: string; spend: number; value: number }[] } | null;
  /** Running ads against stock, or null when either is not known. */ adStock: AdStock | null;
  search: { query: string; impressions: number; clicks: number; position: number | null } | null;
};
export type Kind = 'orders' | 'tone' | 'campaign' | 'adstock' | 'restock' | 'ads' | 'promote' | 'search';
export type Action = { kind: Kind; title: string; why: string; theme?: string; plan?: number };
const count = (value: number) => Math.round(value).toLocaleString('en-IN');

/**
 * Up to three things worth doing, from fixed rules in a fixed order: losses first, then dates that cannot move, then money, then chances.
 * Each rule gives at most one, and says the figures that set it off. When no rule applies the list is short or empty.
 */
export function actionsOf({ orders, tone, due, styles, targetWeeks, planned, ads, adStock, search }: Facts): Action[] {
  const found: Action[] = [];
  const change = orders && orders.before >= 30 ? changeOf(orders.now, orders.before) : null;
  if (change !== null && change <= -20) {
    const worst = orders!.channels.toSorted((a, b) => (a.orders - a.before) - (b.orders - b.before))[0];
    found.push({ kind: 'orders', title: 'Find out why orders fell', why: `${count(orders!.now)} orders, ${-change}% fewer than the ${count(orders!.before)} of the week before.${worst && worst.orders < worst.before ? ` The largest fall is in “${CHANNELS[worst.group]}”: ${count(worst.before)} to ${count(worst.orders)}.` : ''}` });
  }
  const bad = tone.filter(({ negative, items }) => negative >= 5 && negative / items >= 0.1).toSorted((a, b) => b.negative - a.negative)[0];
  if (bad) found.push({ kind: 'tone', title: `Answer the criticism about ${bad.label.toLowerCase()}`, why: `${count(bad.negative)} of ${count(bad.items)} posts and articles about it are negative. Read them and agree one reply.`, theme: bad.theme });
  const next = due.toSorted((a, b) => a.start.localeCompare(b.start))[0];
  if (next) found.push({ kind: 'campaign', title: `Get “${next.name}” signed off`, why: `It starts on ${next.start} and is still “${next.status}”.`, plan: next.id });
  // Only when it is a real part of the budget. The ads page lists the small ones too.
  const wasted = adStock?.low.find(({ spend }) => spend >= adStock.spend * 0.05);
  if (wasted) found.push({ kind: 'adstock', title: `Pause the ads for ${wasted.style.name}, or restock it`, why: `${lowText(wasted)} Its running ads took ${Math.round(100 * wasted.spend / adStock!.spend)}% of ad spend in these seven days.` });
  const short = (styles ?? []).filter(({ name, low }) => low.weekly >= 10 && name !== wasted?.style.name).toSorted((a, b) => b.low.weekly * b.price - a.low.weekly * a.price)[0];
  if (short) found.push({ kind: 'restock', title: adStock?.low.some(({ style }) => style.name === short.name) ? `Restock ${short.name}, or pause its ads` : `Restock ${short.name}, or keep it out of ads`, why: short.versions === 1 ? `It sells about ${count(short.weekly)} a week and has ${count(short.stock ?? 0)} left.`
    : `${count(short.low.versions)} of its ${count(short.versions)} colour and size versions have less than a week of stock. Together they sell about ${count(short.low.weekly)} a week.` });
  const usual = ads && ads.spend > 0 && ads.purchases >= 10 ? ads.value / ads.spend : null;
  const weak = usual ? ads!.campaigns.filter(({ spend, value }) => spend >= ads!.spend * 0.1 && value / spend < usual / 2).toSorted((a, b) => b.spend - a.spend)[0] : undefined;
  if (weak) found.push({ kind: 'ads', title: `Check the ad campaign “${weak.name}”`, why: `It took ${Math.round(100 * weak.spend / ads!.spend)}% of ad spend. Meta counts ₹${(weak.value / weak.spend).toFixed(1)} of sales for each ₹1, against ₹${usual!.toFixed(1)} for all ads. If it is meant to sell, move budget away from it.` });
  const extra = (styles ?? []).filter(({ name, excess, low }) => excess > 0 && !planned.includes(name) && low.weekly < 10).toSorted((a, b) => b.excess * b.price - a.excess * a.price)[0];
  if (extra) found.push({ kind: 'promote', title: `Plan a campaign for ${extra.name}`, why: `It has ${count(extra.excess)} units more than ${targetWeeks} weeks of sales need, and no campaign yet.` });
  if (search) found.push({ kind: 'search', title: `Rewrite the Google title for “${search.query}”`, why: `Google showed your site ${count(search.impressions)} times for it, at position ${search.position?.toFixed(0) ?? '—'}, but only ${count(search.clicks)} people clicked. That is less than half your usual rate at that position.` });
  return found.slice(0, 3);
}
