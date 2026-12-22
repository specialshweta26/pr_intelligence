import Link from 'next/link';
import { Section, StatLink } from '@/components/insight-kit';
import { TrendChart } from '@/components/trend-chart';
import { dayName, field } from '@/app/youtube/parts';
import { INTENTS, KINDS, SEGMENTS } from '@/lib/search-console/classify';
import { shiftDay } from '@/lib/search-console/collect';
import { addCompared, dailyQueries, FINDS, findRows, pairs, queryRows, ctr, type Find } from '@/lib/search-console/report';
import { Change, count, FiguresTable, openSearch, place, rate } from '../parts';

export const metadata = { title: 'Search queries' };
export const dynamic = 'force-dynamic';

const PER_PAGE = 50;
const SORTS = { impressions: 'Impressions', clicks: 'Clicks', rate: 'Click rate', position: 'Position' } as const;
const pick = <T extends object>(options: T, value: string): keyof T | '' => Object.hasOwn(options, value) ? value as keyof T : '';

export default async function SearchQueriesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const read = (name: string) => typeof params[name] === 'string' ? params[name].trim().slice(0, 200) : '';
  const opened = await openSearch('/search/queries', 'Search queries', 'Every search Google names that showed {brand}’s website.');
  if (!opened.ready) return opened.body;
  const { project, window, link } = opened.ready;
  const chosen = { kind: pick(KINDS, read('kind')), segment: pick(SEGMENTS, read('segment')), intent: pick(INTENTS, read('intent')), find: pick(FINDS, read('find')) as Find | '', product: read('product'), q: read('q').toLowerCase() };
  const sort = pick(SORTS, read('sort'));
  const all = await queryRows(project.id, window);

  const term = all.find(({ id }) => String(id) === read('term'));
  if (term) {
    const [days, found] = await Promise.all([dailyQueries(project.id, window.compared ? window.previousStart : window.start, window.end, term.id), pairs(project.id, window, { termId: term.id })]);
    const byDay = new Map(days.map((row) => [row.day, row]));
    const points = Array.from({ length: window.days }, (_, i) => shiftDay(window.start, i)).map((day) => ({ key: day, label: dayName(day), title: dayName(day), hrefs: {},
      values: { query: { items: byDay.get(day)?.impressions ?? 0, previous: window.compared ? byDay.get(shiftDay(day, -window.days))?.impressions ?? 0 : null, net: null, interactions: byDay.get(day)?.clicks ?? 0 } } }));
    return <div className="space-y-5">{opened.head}
      <p className="text-sm"><Link href={link('/search/queries')} className="text-sky-300 hover:underline">All searches</Link></p>
      <h2 className="text-lg font-semibold">“{term.query}”</h2>
      <p className="text-sm text-slate-400">{[...new Set([KINDS[term.kind], SEGMENTS[term.segment], INTENTS[term.intent], term.product])].filter(Boolean).join(' · ')}</p>
      <section className="grid gap-3 sm:grid-cols-4"><StatLink label="Impressions" value={count(term.now.impressions)} note={<Change row={term} window={window} />} /><StatLink label="Clicks" value={count(term.now.clicks)} note={<Change row={term} of="clicks" window={window} />} />
        <StatLink label="Click rate" value={rate(term.now)} /><StatLink label="Position" value={place(term.now.position)} note={<Change row={term} of="position" window={window} />} /></section>
      <TrendChart title="This search per day" points={points} metrics={['items', 'interactions']} labels={{ items: 'Impressions', interactions: 'Clicks' }} hint="" comparison={window.compared ? `${window.previousStart} to ${window.previousEnd}` : null} series={[{ key: 'query', label: 'This search', color: '#3987e5' }]} />
      <Section title="Pages it found" note="From the largest rows of each of the last 100 days, so small pages can be missing.">{found.length ? <FiguresTable head="Page" window={window} rows={found.slice(0, 50).map((row) => ({ ...row, key: row.page, label: row.page, href: link('/search/pages', { url: row.page }) }))} /> : <p className="text-sm text-slate-400">No page was saved for this search in these dates.</p>}</Section>
    </div>;
  }

  const base = chosen.find ? findRows(all, window, chosen.find === 'overlap' ? await pairs(project.id, window) : [])[chosen.find] : all;
  const rows = base.filter((row) => (!chosen.kind || row.kind === chosen.kind) && (!chosen.segment || row.segment === chosen.segment) && (!chosen.intent || (row.intent === chosen.intent && row.kind !== 'unrelated'))
    && (!chosen.product || row.product === chosen.product) && (!chosen.q || row.query.toLowerCase().includes(chosen.q)) && (row.now.impressions > 0 || ['falling', 'weaker', 'quieter'].includes(chosen.find)));
  const order = { impressions: (row: typeof rows[number]) => -row.now.impressions, clicks: (row: typeof rows[number]) => -row.now.clicks, rate: (row: typeof rows[number]) => -(ctr(row.now) ?? 0), position: (row: typeof rows[number]) => row.now.position ?? 999 };
  // A finding keeps its own order, most important first, until someone sorts it.
  const sorted = sort ? rows.toSorted((a, b) => order[sort](a) - order[sort](b)) : rows;
  const last = Math.max(1, Math.ceil(sorted.length / PER_PAGE));
  const page = Math.min(last, Math.max(1, Math.round(Number(read('page'))) || 1));
  const sum = addCompared(rows);
  const kept = (more: Record<string, string | undefined> = {}) => link('/search/queries', { ...chosen, sort, ...more });
  const select = (name: string, label: string, options: Record<string, string>, value: string) => <select name={name} aria-label={label} defaultValue={value} className={field}><option value="">{label}: all</option>{Object.entries(options).map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select>;
  const products = [...new Set(all.flatMap(({ product }) => product ?? []))].toSorted();

  return <div className="space-y-5">{opened.head}
    <form action="/search/queries" className="panel flex flex-wrap items-center gap-2 p-3">
      {[...new URL(link('/x'), 'http://x').searchParams].map(([key, value]) => <input key={key} type="hidden" name={key} value={value} />)}
      <input name="q" defaultValue={chosen.q} placeholder="Words in the search" aria-label="Words in the search" className={`${field} w-52`} />
      {select('kind', 'Kind', KINDS, chosen.kind)}{select('segment', 'Segment', SEGMENTS, chosen.segment)}{select('intent', 'Intent', INTENTS, chosen.intent)}
      {select('product', 'Product', Object.fromEntries(products.map((name) => [name, name])), chosen.product)}{select('find', 'Finding', Object.fromEntries(Object.entries(FINDS).map(([key, [name]]) => [key, name])), chosen.find)}
      <button className="rounded-lg bg-sky-500/80 px-3 py-1.5 text-sm font-medium text-white hover:bg-sky-500">Show</button>
      <Link href={link('/search/queries')} className="text-sm text-sky-300 hover:underline">Clear</Link>
    </form>
    <p className="text-sm text-slate-300">{count(rows.length)} searches, {count(sum.now.impressions)} impressions, {count(sum.now.clicks)} clicks, {rate(sum.now)} click rate, position {place(sum.now.position)}.
      {chosen.find && <span className="text-slate-400"> {FINDS[chosen.find][0]}: {FINDS[chosen.find][1]}.{['rising', 'fresh', 'falling', 'weaker', 'quieter'].includes(chosen.find) && !window.compared ? ' Nothing is listed until the period before has been read.' : ''}</span>}</p>
    <section className="panel p-4">
      <p className="mb-2 flex flex-wrap gap-3 text-xs text-slate-400">Sort by {Object.entries(SORTS).map(([key, label]) => <Link key={key} href={kept({ sort: key })} aria-current={sort === key || undefined} className={sort === key ? 'text-slate-100' : 'text-sky-300 hover:underline'}>{label}</Link>)}</p>
      {sorted.length ? <FiguresTable head="Search" window={window} rows={sorted.slice((page - 1) * PER_PAGE, page * PER_PAGE).map((row) => ({ ...row, key: String(row.id), label: row.query, href: link('/search/queries', { term: String(row.id) }) }))} /> : <p className="text-sm text-slate-400">No search matches.</p>}
      {last > 1 && <nav aria-label="Pages" className="mt-3 flex items-center gap-4 text-sm text-slate-400">{page > 1 && <Link className="text-sky-300 hover:underline" href={kept({ page: String(page - 1) })}>Previous</Link>}Page {page} of {last}{page < last && <Link className="text-sky-300 hover:underline" href={kept({ page: String(page + 1) })}>Next</Link>}</nav>}
    </section>
  </div>;
}
