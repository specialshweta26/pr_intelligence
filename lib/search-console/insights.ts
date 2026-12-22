import { add, addCompared, findRows, floorOf, growth, type Compared, type DayRow, type Find, type Pair, type QueryRow, type Window } from './report';

export type Insight = { name: string; tone: 'good' | 'watch' | 'act'; text: string; action: string; link: Record<string, string> };
const count = (n: number) => Math.round(n).toLocaleString('en-IN');
export const percent = (value: number | null, digits = 0) => value === null ? '—' : `${(100 * value).toFixed(digits)}%`;
const names = (rows: QueryRow[]) => rows.slice(0, 3).map(({ query }) => `“${query}”`).join(', ');
const searches = (n: number) => `${count(n)} ${n === 1 ? 'search' : 'searches'}`;

/** What stands out, by fixed rules. Growth rules stay silent until the period before was read too. */
export function insights(rows: QueryRow[], window: Window, days: DayRow[], pages: Pair[]): Insight[] {
  const found = findRows(rows, window, pages);
  const least = floorOf(rows);
  const list: Insight[] = [];
  const say = (name: string, tone: Insight['tone'], text: string, action: string, link: Record<string, string>) => list.push({ name, tone, text, action, link });
  const up = ({ now, before }: Compared) => growth(now.impressions, before.impressions) ?? 0;

  if (window.compared) {
    const brand = addCompared(rows.filter(({ kind }) => kind === 'brand'));
    const daily = days.filter(({ key, day }) => key === 'brand' && day >= window.start && day <= window.end);
    const half = Math.floor(window.days / 2);
    const middle = new Date(Date.parse(window.start) + half * 86_400_000).toISOString().slice(0, 10);
    const perDay = (first: boolean) => add(daily.filter(({ day }) => first ? day < middle : day >= middle)).impressions / Math.max(1, first ? half : window.days - half);
    // Sustained: the second half of the period is no weaker than the first, so one busy day is not called momentum.
    if (brand.now.impressions >= least && up(brand) >= 0.1 && perDay(false) >= perDay(true)) say('Brand momentum', 'good', `Branded impressions are up ${percent(up(brand))}, and the second half of the period was no weaker than the first.`, 'Check which campaigns ran, on PR impact', { kind: 'brand' });
    const products = Map.groupBy(rows.filter(({ product, kind }) => product && kind !== 'unrelated'), ({ product }) => product!);
    const growing = [...products].map(([name, group]) => ({ name, ...addCompared(group) })).filter((row) => row.now.impressions >= least * 2 && row.before.impressions >= least && up(row) >= 0.3).toSorted((a, b) => (b.now.impressions - b.before.impressions) - (a.now.impressions - a.before.impressions));
    for (const row of growing.slice(0, 2)) say('Emerging product demand', 'good', `${row.name}: impressions up ${percent(up(row))} to ${count(row.now.impressions)}.`, 'Check stock and marketing for it', { product: row.name });
    const buying = addCompared(rows.filter(({ intent, kind }) => intent === 'purchase' && kind !== 'unrelated'));
    if (buying.now.impressions >= least && up(buying) >= 0.2) say('Commercial opportunity', 'good', `Searches with buying words are up ${percent(up(buying))}.`, 'Improve product pages and checkout', { intent: 'purchase' });
    const trust = addCompared(found.complaints);
    if (trust.now.impressions >= Math.min(50, least) && (up(trust) >= 0.25 || !trust.before.impressions)) say('Reputation risk', 'act', `Searches about fakes, complaints and refunds ${trust.before.impressions ? `are up ${percent(up(trust))}` : 'are new'}: ${names(found.complaints)}.`, 'Read the customer feedback behind them', { find: 'complaints' });
    if (found.quieter.length) say('Demand decline', 'watch', `${searches(found.quieter.length)} lost impressions while the ranking held: ${names(found.quieter)}.`, 'Find out why fewer people ask', { find: 'quieter' });
    if (found.weaker.length) say('Visibility decline', 'act', `${searches(found.weaker.length)} lost impressions and ranking: ${names(found.weaker)}.`, 'Look for an SEO problem', { find: 'weaker' });
  }
  const rule = (find: Find, name: string, action: string) => { const group = found[find]; if (group.length) say(name, 'act', `${searches(group.length)}, ${count(add(group.map(({ now }) => now)).impressions)} impressions: ${names(group)}.`, action, { find }); };
  rule('clicks', 'Seen but not clicked', 'Improve the title and description shown in Google');
  rule('near', 'Close to the top', 'Improve the page that ranks for each');
  rule('gap', 'Content gap', 'Create a page that answers it');
  rule('overlap', 'Pages competing', 'Decide which page should rank');
  return list;
}

/** Brand searches in the week before and after an event, or null when either week is not complete. */
export function lift(daily: Map<string, number>, day: string, span = 7) {
  const at = (by: number) => daily.get(new Date(Date.parse(day) + by * 86_400_000).toISOString().slice(0, 10));
  const [before, after] = [Array.from({ length: span }, (_, i) => at(i - span)), Array.from({ length: span }, (_, i) => at(i))];
  if ([...before, ...after].some((value) => value === undefined)) return null;
  const mean = (list: (number | undefined)[]) => list.reduce<number>((all, value) => all + value!, 0) / span;
  return { before: mean(before), after: mean(after), change: growth(mean(after), mean(before)) };
}

/**
 * How closely two daily series move together when the second is read `lag` days later. Day-to-day changes are compared, not
 * levels, because two lines that both rise would always look related.
 */
export function lagged(cause: Map<string, number>, effect: Map<string, number>, lag: number) {
  const step = (map: Map<string, number>, day: string, by: number) => { const at = (n: number) => map.get(new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10)); const [b, a] = [at(by), at(by - 1)]; return a === undefined || b === undefined ? null : b - a; };
  const points = [...cause.keys()].flatMap((day) => { const [x, y] = [step(cause, day, 0), step(effect, day, lag)]; return x === null || y === null ? [] : [[x, y]]; });
  if (points.length < 21) return null;
  const mean = (i: number) => points.reduce((all, point) => all + point[i], 0) / points.length;
  const [mx, my] = [mean(0), mean(1)];
  const sum = (f: (x: number, y: number) => number) => points.reduce((all, [x, y]) => all + f(x - mx, y - my), 0);
  const spread = Math.sqrt(sum((x) => x * x) * sum((_, y) => y * y));
  return spread ? { value: sum((x, y) => x * y) / spread, days: points.length } : null;
}
