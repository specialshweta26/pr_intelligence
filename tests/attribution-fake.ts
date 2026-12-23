/** A stand-in for the CDP with made-up orders. Nothing here is a real figure. */
const groups = ['Organic', 'Direct', 'Owned', 'Paid', 'Unknown', 'none'] as const;
type Order = { at: string; revenue: number; fresh: boolean; first: string; last: string };
const KINDS: Record<string, { bucket: string; group: string | null; label: string; source: string; medium: string; basis: string }> = {
  paid: { bucket: 'paid', group: 'Paid', label: 'Google Ads', source: 'google', medium: 'cpc', basis: 'checkout' }, social: { bucket: 'organic_social', group: 'Organic', label: 'Organic social', source: 'ig', medium: 'social', basis: 'utm' },
  search: { bucket: 'organic_search', group: 'Organic', label: 'Organic search', source: 'google', medium: '', basis: 'shopify' }, direct: { bucket: 'direct', group: 'Direct', label: 'Direct / untagged', source: 'direct', medium: '', basis: 'checkout' },
  owned: { bucket: 'owned', group: 'Owned', label: 'Email', source: 'mail', medium: 'email', basis: 'utm' }, none: { bucket: 'none', group: null, label: 'Not traced', source: '', medium: '', basis: 'none' },
};
const tally = (orders: Order[]) => ({ orders: orders.length, revenue: orders.reduce((all, { revenue }) => all + revenue, 0), newCustomers: orders.filter(({ fresh }) => fresh).length });
const groupOf = (kind: string) => KINDS[kind].group ?? 'none';

export function report(orders: Order[], stores: string[], from: string, to: string) {
  const hourly = from === to;
  const split = (rows: Order[], side: 'first' | 'last') => Object.fromEntries(groups.map((group) => [group, tally(rows.filter((order) => groupOf(order[side]) === group))]));
  const slots = [...new Set(orders.map(({ at }) => at.slice(0, hourly ? 13 : 10)))].toSorted();
  const channels = (side: 'first' | 'last') => Object.keys(KINDS).map((kind) => ({ ...KINDS[kind], ...tally(orders.filter((order) => order[side] === kind)) })).filter((row) => row.orders);
  const traced = orders.filter(({ last }) => last !== 'none').length;
  return { range: 'custom', generatedAt: '2026-12-22T11:49:18.542Z', currency: 'INR', stores: stores.map((shopDomain) => ({ store: shopDomain.split('.')[0], shopDomain, orders: orders.length, withJourney: 0 })),
    totals: { ...tally(orders), withJourney: 0, withCheckout: traced, avgDaysToConversion: null }, first: channels('first'), last: channels('last'),
    matrix: Object.fromEntries(groups.map((group) => [group, split(orders.filter(({ first }) => groupOf(first) === group), 'last')])),
    sources: (['first', 'last'] as const).flatMap((touch) => channels(touch).map((row) => ({ touch, sourceType: '', ...row }))),
    trendUnit: hourly ? 'hour' : 'day', trend: slots.map((slot) => { const rows = orders.filter(({ at }) => at.startsWith(slot)); return { at: hourly ? `${slot}:00` : slot, ...tally(rows), first: split(rows, 'first'), last: split(rows, 'last') }; }),
    recent: orders.slice(-200).reverse().map((order, i) => ({ name: `#T${1000 + i}`, store: 'test', createdAt: `${order.at}:00+05:30`, revenue: order.revenue, customerOrderIndex: order.fresh ? 1 : 2, daysToConversion: null, first: { ...KINDS[order.first], sourceType: '', reason: 'Made up' }, last: { ...KINDS[order.last], sourceType: '', reason: 'Made up' } })),
    notes: ['2 cancelled orders are left out.'] };
}

export function madeUpOrders(from: string, to: string, perDay = 30): Order[] {
  const orders: Order[] = [];
  const [lasts, firsts] = [['paid', 'paid', 'paid', 'direct', 'social', 'paid', 'search', 'owned', 'paid', 'none'], ['none', 'paid', 'social', 'none', 'search', 'paid', 'none']];
  for (let day = Date.parse(from); day <= Date.parse(to); day += 86_400_000) for (let i = 0; i < perDay; i++) {
    const last = lasts[(i + day / 86_400_000) % lasts.length];
    orders.push({ at: `${new Date(day).toISOString().slice(0, 10)}T${String(i * 17 % 24).padStart(2, '0')}:15`, revenue: 1500 + i * 37 % 900, fresh: i % 3 > 0, first: last === 'none' ? 'none' : firsts[i % firsts.length], last });
  }
  return orders.toSorted((a, b) => a.at.localeCompare(b.at));
}

export type Fake = { keys: Record<string, string[]>; /** Brands of a shared key, with the stores of each. */ brands?: Record<string, { id: string; name: string; stores: string[] }[]>; status?: number; asked: { key: string; query: Record<string, string> }[] };
export function fakeCdp(cdp: Fake): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    const key = new Headers(init?.headers).get('authorization')?.replace('Bearer ', '') ?? '';
    const { pathname, searchParams } = new URL(String(url));
    if (pathname === '/api/v1/brands') return cdp.keys[key] ? Response.json((cdp.brands?.[key] ?? [{ id: key, name: 'Only' }]).map(({ id, name }) => ({ id, name }))) : new Response('{}', { status: 401 });
    const query = Object.fromEntries(searchParams);
    cdp.asked.push({ key, query });
    if (cdp.status) return new Response('{"error":"x"}', { status: cdp.status });
    if (!cdp.keys[key]) return new Response('{"error":"Unauthorized"}', { status: 401 });
    const [from, to] = [query.from ?? '2026-12-22', query.to ?? '2026-12-22'];
    return new Response(JSON.stringify(report(madeUpOrders(from, to), cdp.brands?.[key]?.find(({ id }) => id === query.brandId)?.stores ?? cdp.keys[key], from, to)));
  }) as typeof fetch;
}
