import Link from 'next/link';
import { Section, StatLink } from '@/components/insight-kit';
import { TrendChart } from '@/components/trend-chart';
import { dayName } from '@/app/youtube/parts';
import { INTENTS, KINDS, SEGMENTS, type Kind } from '@/lib/search-console/classify';
import { shiftDay } from '@/lib/search-console/collect';
import { insights, percent } from '@/lib/search-console/insights';
import { add, addCompared, dailyQueries, findRows, pairs, queryRows, split, type Compared, type QueryRow } from '@/lib/search-console/report';
import { chartEvents } from '@/lib/calendar';
import { Change, count, FiguresTable, KIND_COLORS, openSearch, place, rate } from './parts';

export const metadata = { title: 'Search demand' };
export const dynamic = 'force-dynamic';

const TONES = { good: ['#34d399', 'Growing'], watch: ['#fbbf24', 'Watch'], act: ['#f87171', 'Act'] } as const;
const countryName = (code: string) => code === 'zzz' ? 'Unknown' : code === 'ind' ? 'India' : NAMES[code] ?? code.toUpperCase();
const NAMES: Record<string, string> = { usa: 'United States', gbr: 'United Kingdom', are: 'United Arab Emirates', aus: 'Australia', can: 'Canada', sgp: 'Singapore', deu: 'Germany', npl: 'Nepal', bgd: 'Bangladesh', lka: 'Sri Lanka', pak: 'Pakistan', nzl: 'New Zealand', zaf: 'South Africa', sau: 'Saudi Arabia', qat: 'Qatar', omn: 'Oman', kwt: 'Kuwait', bhr: 'Bahrain', mys: 'Malaysia', idn: 'Indonesia', fra: 'France', nld: 'Netherlands', ita: 'Italy', esp: 'Spain', irl: 'Ireland', jpn: 'Japan', phl: 'Philippines', tha: 'Thailand', vnm: 'Vietnam', bra: 'Brazil', mex: 'Mexico', bel: 'Belgium', che: 'Switzerland', swe: 'Sweden', nor: 'Norway', dnk: 'Denmark', pol: 'Poland', tur: 'Turkey', rus: 'Russia', chn: 'China', hkg: 'Hong Kong', kor: 'South Korea', ken: 'Kenya', nga: 'Nigeria', mus: 'Mauritius', mdv: 'Maldives', btn: 'Bhutan' };

export default async function SearchPage() {
  const opened = await openSearch('/search', 'Search demand', 'What people type into Google before they see {brand}’s website, from Google Search Console.');
  if (!opened.ready) return opened.body;
  const { project, name, property, window, link } = opened.ready;
  const first = window.compared ? window.previousStart : window.start;
  const [[total], devices, countries, native, rows, daily, pages, events] = await Promise.all([
    split(project.id, 'total', window), split(project.id, 'device', window), split(project.id, 'country', window), split(project.id, 'brand', window),
    queryRows(project.id, window), dailyQueries(project.id, first, window.end), pairs(project.id, window),
    chartEvents(project.id, { start: window.start, end: window.end }, () => link('/search/impact')),
  ]);
  const queries = (more: Record<string, string>) => link('/search/queries', more);
  const group = <K extends string>(by: (row: QueryRow) => K | null) => {
    // Never copy a list per row here: a brand has tens of thousands of searches, and the whole server waits while they are grouped.
    const map = Map.groupBy(rows, by);
    return [...map].flatMap(([key, list]) => key ? [[key, list] as const] : []).map(([key, list]) => ({ key, ...addCompared(list) })).filter(({ now }) => now.impressions).toSorted((a, b) => b.now.impressions - a.now.impressions);
  };
  const [kinds, segments, intents, products] = [group((row) => row.kind), group((row) => row.segment), group((row) => row.kind === 'unrelated' ? null : row.intent), group((row) => row.product)];
  const empty: Compared = { now: add([]), before: add([]) };
  const kind = (key: Kind): Compared => kinds.find((row) => row.key === key) ?? empty;
  const buying = intents.find(({ key }) => key === 'purchase') ?? empty;
  const named = add(rows.map(({ now }) => now));
  const all = total ?? empty;
  const found = findRows(rows, window, pages);
  const notes = insights(rows, window, daily, pages);
  const nativeOf = (key: string) => native.find((row) => row.key === key) ?? empty;
  const nativeAll = nativeOf('BRANDED').now.impressions + nativeOf('NON_BRANDED').now.impressions;
  const byDay = new Map(daily.map((row) => [`${row.day}:${row.key}`, row]));
  const shown = (['brand', 'other', 'person'] as const).filter((key) => daily.some((row) => row.key === key));
  const points = Array.from({ length: window.days }, (_, i) => shiftDay(window.start, i)).map((day) => ({ key: day, label: dayName(day), title: dayName(day),
    values: Object.fromEntries(shown.map((key) => { const row = byDay.get(`${day}:${key}`); return [key, { items: row?.impressions ?? 0, previous: window.compared ? byDay.get(`${shiftDay(day, -window.days)}:${key}`)?.impressions ?? 0 : null, net: null, interactions: row?.clicks ?? 0 }]; })),
    hrefs: Object.fromEntries(shown.map((key) => [key, queries({ kind: key, period: 'custom', start: day, end: day })])) }));
  const list = (items: QueryRow[], empty: string) => items.length ? <ul className="divide-y divide-white/5 text-sm">{items.slice(0, 8).map((row) => <li key={row.id} className="flex items-baseline justify-between gap-3 py-1.5">
    <Link href={queries({ term: String(row.id) })} className="truncate text-slate-200 hover:text-sky-300 hover:underline">{row.query}</Link><span className="shrink-0 text-xs text-slate-400">{count(row.now.impressions)} <Change row={row} window={window} /></span></li>)}</ul>
    : <p className="text-sm text-slate-400">{empty}</p>;
  const waiting = 'Shown once the period before has been read too.';

  return <div className="space-y-5">
    {opened.head}
    <section aria-label="Headline figures" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <StatLink label="Branded impressions" color={KIND_COLORS.brand} value={count(kind('brand').now.impressions)} href={queries({ kind: 'brand' })} note={<Change row={kind('brand')} window={window} />} />
      <StatLink label="Branded clicks" value={count(kind('brand').now.clicks)} href={queries({ kind: 'brand', sort: 'clicks' })} note={<Change row={kind('brand')} of="clicks" window={window} />} />
      <StatLink label="Non-branded clicks" color={KIND_COLORS.other} value={count(kind('other').now.clicks)} href={queries({ kind: 'other', sort: 'clicks' })} note={<Change row={kind('other')} of="clicks" window={window} />} />
      <StatLink label="Buying-intent impressions" value={count(buying.now.impressions)} href={queries({ intent: 'purchase' })} note={<Change row={buying} window={window} />} />
      <StatLink label="All impressions" value={count(all.now.impressions)} href={queries({})} note={<Change row={all} window={window} />} />
      <StatLink label="All clicks" value={count(all.now.clicks)} href={queries({ sort: 'clicks' })} note={<Change row={all} of="clicks" window={window} />} />
      <StatLink label="Click rate" value={rate(all.now)} href={queries({ find: 'clicks' })} note="clicks for each impression" />
      <StatLink label="Average position" value={place(all.now.position)} href={queries({ find: 'near' })} note={<Change row={all} of="position" window={window} />} />
    </section>
    <p className="text-xs text-slate-500">Google does not name rare searches. The named ones hold {percent(all.now.impressions ? named.impressions / all.now.impressions : null)} of all impressions and {percent(all.now.clicks ? named.clicks / all.now.clicks : null)} of clicks; everything below except devices and countries counts those.</p>

    <TrendChart title="Searches per day" points={points} metrics={['items', 'interactions']} labels={{ items: 'Impressions', interactions: 'Clicks' }} comparison={window.compared ? `${window.previousStart} to ${window.previousEnd}` : null}
      hint="Click any point to list that day’s searches." series={shown.map((key) => ({ key, label: KINDS[key], color: KIND_COLORS[key] }))} events={events} />

    <Section title="What stands out" note="Found by fixed rules, not by AI. Each one opens the searches behind it.">
      {notes.length ? <ul className="divide-y divide-white/5">{notes.map((note) => <li key={note.name + note.text} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2 text-sm">
        <span className="flex w-52 shrink-0 items-center gap-2 font-medium"><span className="size-2 rounded-full" style={{ background: TONES[note.tone][0] }} />{note.name}<span className="sr-only">({TONES[note.tone][1]})</span></span>
        <span className="min-w-0 flex-1 basis-72 text-slate-300">{note.text}</span><Link href={queries(note.link)} className="text-sky-300 hover:underline">{note.action}</Link></li>)}</ul>
        : <p className="text-sm text-slate-400">Nothing passed a rule in this period.</p>}
      {!window.compared && <p className="mt-2 text-xs text-slate-500">Growth findings are off: the period before has not been read.</p>}
    </Section>

    <div className="grid gap-5 xl:grid-cols-2">
      <Section title="Branded and non-branded" note="Shares are of the searches that found your site, not of the market.">
        <FiguresTable head="Kind" window={window} share={named.impressions} rows={kinds.map((row) => ({ ...row, label: KINDS[row.key], href: queries({ kind: row.key }) }))} />
        <p className="mt-3 text-xs text-slate-400">{nativeAll ? `Google’s own split, which also counts the searches it does not name: ${percent(nativeOf('BRANDED').now.impressions / nativeAll)} of impressions are branded.` : 'Google’s own branded split is not available for this property and period.'}</p>
      </Section>
      <Section title="Where people are in the journey" note="From the words they use."><FiguresTable head="Intent" window={window} share={named.impressions} rows={intents.map((row) => ({ ...row, label: INTENTS[row.key], href: queries({ intent: row.key }) }))} /></Section>
      <Section title="Kinds of search"><FiguresTable head="Kind of search" window={window} rows={segments.map((row) => ({ ...row, label: SEGMENTS[row.key], href: queries({ segment: row.key }) }))} /></Section>
      <Section title="Products and categories" note={`Your own products can be named in Setup.`}>{products.length ? <FiguresTable head="Product" window={window} rows={products.slice(0, 14).map((row) => ({ ...row, label: row.key, href: queries({ product: row.key }) }))} /> : <p className="text-sm text-slate-400">No search named a product.</p>}</Section>
    </div>

    <div className="grid gap-5 lg:grid-cols-3">
      <Section title="Rising" action={<Link className="text-sky-300 hover:underline" href={queries({ find: 'rising' })}>All {count(found.rising.length)}</Link>}>{list(found.rising, window.compared ? 'None grew by half.' : waiting)}</Section>
      <Section title="Newly seen" action={<Link className="text-sky-300 hover:underline" href={queries({ find: 'fresh' })}>All {count(found.fresh.length)}</Link>}>{list(found.fresh, window.compared ? 'None.' : waiting)}</Section>
      <Section title="Falling" action={<Link className="text-sky-300 hover:underline" href={queries({ find: 'falling' })}>All {count(found.falling.length)}</Link>}>{list(found.falling, window.compared ? 'None fell by 30%.' : waiting)}</Section>
    </div>

    <div className="grid gap-5 xl:grid-cols-2">
      <Section title="Trust and reputation" note="Searches with words such as fake, complaint, scam, refund or legit." action={<Link className="text-sky-300 hover:underline" href={queries({ segment: 'reputation' })}>All reputation searches</Link>}>{list(found.complaints, 'None in this period.')}</Section>
      <Section title="Close to the top" note="Not branded, average position 4 to 15." action={<Link className="text-sky-300 hover:underline" href={queries({ find: 'near' })}>All {count(found.near.length)}</Link>}>{list(found.near, 'None in this period.')}</Section>
      <Section title="Countries"><FiguresTable head="Country" window={window} share={add(countries.map(({ now }) => now)).impressions} rows={countries.slice(0, 10).map((row) => ({ ...row, label: countryName(row.key) }))} /></Section>
      <Section title="Devices"><FiguresTable head="Device" window={window} share={add(devices.map(({ now }) => now)).impressions} rows={devices.map((row) => ({ ...row, label: row.key[0].toUpperCase() + row.key.slice(1) }))} /></Section>
    </div>

    <Section title="From search to sales" note="Search Console stops at the click. These need other sources, so they are left empty rather than estimated.">
      <dl className="grid gap-3 text-sm sm:grid-cols-3">{[['New organic users', 'Needs Google Analytics 4'], ['Returning organic users', 'Needs Google Analytics 4'], ['Organic revenue', 'Needs Google Analytics 4 or order attribution']].map(([label, needs]) => <div key={label}><dt className="text-slate-400">{label}</dt><dd className="mt-0.5 text-slate-300">— <span className="text-xs text-slate-500">{needs}</span></dd></div>)}</dl>
    </Section>
    <p className="text-xs text-slate-500">Source: Google Search Console, web results, {property.property}. An impression means {name}’s site appeared in someone’s results.</p>
  </div>;
}
