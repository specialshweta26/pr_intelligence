import Link from 'next/link';
import { Count, Section, sideColors, sideLabels } from '@/components/insight-kit';
import { TrendChart } from '@/components/trend-chart';
import { dayName } from '@/app/youtube/parts';
import { chartEvents } from '@/lib/calendar';
import { getProjects } from '@/lib/data';
import { intelligenceHref, intelligenceScope } from '@/lib/intelligence-scope';
import { brandSnapshot } from '@/lib/portfolio';
import { shiftDay } from '@/lib/search-console/collect';
import { lagged, lift, percent } from '@/lib/search-console/insights';
import { dailyQueries } from '@/lib/search-console/report';
import { count, KIND_COLORS, openSearch } from '../parts';

export const metadata = { title: 'PR impact on search' };
export const dynamic = 'force-dynamic';

const SIDES = ['article', 'post', 'video'] as const;
const LAGS = [0, 1, 2, 3, 5, 7];

export default async function SearchImpactPage() {
  const opened = await openSearch('/search/impact', 'PR impact on search', 'Whether people search for {brand} more after news, posts and campaigns.');
  if (!opened.ready) return opened.body;
  const { project, name, window, scope: given, link } = opened.ready;
  const scope = { ...intelligenceScope({ period: 'custom', start: window.start, end: window.end, market: given.market }), brand: project.id };
  const evidence = (more: Record<string, string | undefined>) => intelligenceHref('/intelligence/evidence', scope, more);
  const dayOf = (day: string) => ({ evidenceFrom: new Date(`${day}T00:00:00+05:30`).toISOString(), evidenceTo: new Date(Date.parse(`${day}T00:00:00+05:30`) + 86_400_000).toISOString() });
  const full = (await getProjects()).find(({ id }) => id === project.id)!;
  const [searches, brand, events] = await Promise.all([dailyQueries(project.id, shiftDay(window.start, -8), shiftDay(window.end, 7)), brandSnapshot(full, scope, 1), chartEvents(project.id, scope, evidence)]);
  const finalEnd = opened.ready.property.finalDay ?? window.end;
  // A day that was read without a branded search is a real zero; a day not read is unknown.
  const branded = new Map(Object.keys(opened.ready.property.days).filter((day) => day <= finalEnd).map((day) => [day, 0]));
  for (const row of searches) if (row.key === 'brand' && branded.has(row.day)) branded.set(row.day, row.impressions);
  const days = Array.from({ length: window.days }, (_, i) => shiftDay(window.start, i));
  // One day is split by hour on other pages; this page compares days.
  const mentions = Object.fromEntries(SIDES.map((side) => { const map = new Map(days.map((day) => [day, 0])); for (const slot of brand?.slots ?? []) if (slot.kind === side) { const day = slot.label.slice(0, 10); if (map.has(day)) map.set(day, map.get(day)! + Number(slot.items)); } return [side, map]; })) as Record<typeof SIDES[number], Map<string, number>>;
  const chart = (day: string, values: Record<string, number | null>, hrefs: Record<string, string>) => ({ key: day, label: dayName(day), title: dayName(day), hrefs, values: Object.fromEntries(Object.entries(values).map(([key, items]) => [key, { items: items ?? 0, previous: null, net: null, interactions: null }])) });
  const jumps = days.flatMap((day) => {
    const now = branded.get(day);
    const week = Array.from({ length: 7 }, (_, i) => branded.get(shiftDay(day, -i - 1)));
    if (now === undefined || week.some((value) => value === undefined)) return [];
    const usual = week.reduce<number>((all, value) => all + value!, 0) / 7;
    return usual && now >= usual * 1.2 && now - usual >= 50 ? [{ day, now, usual }] : [];
  }).toSorted((a, b) => (b.now - b.usual) - (a.now - a.usual)).slice(0, 8);
  const two = (side: typeof SIDES[number], day: string) => (mentions[side].get(day) ?? 0) + (mentions[side].get(shiftDay(day, -1)) ?? 0);
  const relation = SIDES.map((side) => ({ side, values: LAGS.map((lag) => lagged(mentions[side], branded, lag)) }));

  return <div className="space-y-5">{opened.head}
    <TrendChart title="Branded impressions per day" points={days.map((day) => chart(day, { brand: branded.get(day) ?? null }, { brand: link('/search/queries', { kind: 'brand', period: 'custom', start: day, end: day }) }))} metrics={['items']} labels={{ items: 'Impressions' }} hint="Click a point to list that day’s branded searches." series={[{ key: 'brand', label: 'Branded impressions', color: KIND_COLORS.brand }]} events={events} />
    <TrendChart title="News, posts and videos per day" points={days.map((day) => chart(day, Object.fromEntries(SIDES.map((side) => [side, mentions[side].get(day)!])), Object.fromEntries(SIDES.map((side) => [side, evidence({ kind: side, ...dayOf(day) })]))))} metrics={['items']} labels={{ items: 'Items' }} hint="Click a point to open the items behind it." series={SIDES.map((side) => ({ key: side, label: sideLabels[side], color: sideColors[side] }))} events={events} />

    <Section title="Before and after each event" note="Average branded impressions a day: the 7 days before the event, and the 7 days from it on." action={<Link href="/timeline" className="text-sky-300 hover:underline">Add an event</Link>}>
      {events.length ? <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-sm"><thead className="border-b border-white/10 text-xs text-slate-400"><tr><th className="py-2 text-left font-medium">Event</th>{['Day', 'Before', 'After', 'Change'].map((label) => <th key={label} className="px-2 text-right font-medium">{label}</th>)}</tr></thead>
        <tbody className="divide-y divide-white/5">{events.map((event) => { const result = lift(branded, event.day); return <tr key={event.id}><th className="max-w-80 truncate py-1.5 text-left font-normal"><Link href={event.href} className="text-slate-200 hover:text-sky-300 hover:underline">{event.title}</Link></th><td className="px-2 text-right text-slate-400">{dayName(event.day)}</td>
          {result ? <><td className="px-2 text-right tabular-nums">{count(result.before)}</td><td className="px-2 text-right tabular-nums">{count(result.after)}</td><td className="px-2 text-right tabular-nums">{result.change === null ? '—' : `${result.change > 0 ? '+' : ''}${percent(result.change)}`}</td></> : <td colSpan={3} className="px-2 text-right text-xs text-slate-500">needs 14 complete days around it</td>}</tr>; })}</tbody></table></div>
        : <p className="text-sm text-slate-400">No events in this period. Add campaigns and launches on the Timeline page to measure them here.</p>}
    </Section>

    <Section title="Days when branded searches jumped" note="At least 20% above the average of the 7 days before. Items are those of that day and the day before it.">
      {jumps.length ? <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-sm"><thead className="border-b border-white/10 text-xs text-slate-400"><tr><th className="py-2 text-left font-medium">Day</th>{['Impressions', 'Usual', 'Change', ...SIDES.map((side) => sideLabels[side])].map((label) => <th key={label} className="px-2 text-right font-medium">{label}</th>)}</tr></thead>
        <tbody className="divide-y divide-white/5">{jumps.map(({ day, now, usual }) => <tr key={day}><th className="py-1.5 text-left font-normal">{dayName(day)}</th><td className="px-2 text-right tabular-nums">{count(now)}</td><td className="px-2 text-right tabular-nums">{count(usual)}</td><td className="px-2 text-right tabular-nums">+{percent(now / usual - 1)}</td>
          {SIDES.map((side) => <td key={side} className="px-2 text-right"><Count value={two(side, day)} label={`${sideLabels[side]} items`} href={evidence({ kind: side, evidenceFrom: dayOf(shiftDay(day, -1)).evidenceFrom, evidenceTo: dayOf(day).evidenceTo })} /></td>)}</tr>)}</tbody></table></div>
        : <p className="text-sm text-slate-400">No such day in this period.</p>}
    </Section>

    <Section title="How long searches follow coverage" note="How closely day-to-day changes in coverage and in branded impressions move together when searches are read some days later. 1 is exactly together, 0 is no relation.">
      {relation.some(({ values }) => values.some(Boolean)) ? <div className="overflow-x-auto"><table className="w-full min-w-[480px] text-sm"><thead className="border-b border-white/10 text-xs text-slate-400"><tr><th className="py-2 text-left font-medium">Coverage</th>{LAGS.map((lag) => <th key={lag} className="px-2 text-right font-medium">{lag ? `${lag} ${lag === 1 ? 'day' : 'days'} later` : 'Same day'}</th>)}</tr></thead>
        <tbody className="divide-y divide-white/5">{relation.map(({ side, values }) => <tr key={side}><th className="py-1.5 text-left font-normal">{sideLabels[side]}</th>{values.map((value, i) => <td key={LAGS[i]} className="px-2 text-right tabular-nums" title={value ? `${value.days} days compared` : undefined}>{value ? value.value.toFixed(2) : '—'}</td>)}</tr>)}</tbody></table></div>
        : <p className="text-sm text-slate-400">Needs at least 21 complete days. Choose a longer period.</p>}
    </Section>
    <p className="text-xs text-slate-500">These figures show what happened together, not what caused it. Paid ads, promotions, seasons and ranking changes also move searches for {name}. A Google day starts around 12:30 or 13:30 IST, so an event can show up one day apart.</p>
  </div>;
}
