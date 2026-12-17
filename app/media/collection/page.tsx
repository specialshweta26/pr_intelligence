import { getAgilitasScope } from '@/lib/agilitas-scope-server';
import Link from 'next/link';
import { Count } from '@/components/insight-kit';
import { EmptyState, PageHeader } from '@/components/ui';
import { collectedCoverage, collectionRange, countCollectionBy } from '@/lib/coverage-collection';
import { countryName } from '@/lib/country-codes';
import { getCurrentProject } from '@/lib/data';
import { agilitasParams } from '@/lib/agilitas-scope';
import { positiveId, webUrl } from '@/lib/media-relations';
import { one8LeadLabels } from '@/lib/one8-coverage';
import { sourceLabel } from '@/lib/source-label';
import { buttonClass, fieldClass } from '../relation-styles';

export const metadata = { title: 'Collection breakdown' };

const utc = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });
const pageSize = 50;

function Breakdown({ title, rows, href }: { title: string; rows: { name: string; count: number }[]; href: (name: string) => string }) {
  return <section className="panel p-4">
    <h2 className="mb-2 text-sm font-semibold">{title}</h2>
    {rows.length ? <ul className="divide-y divide-white/10 text-sm">
      {rows.map(({ name, count }) => <li key={name} className="flex justify-between gap-3 py-1.5">
        <span className="min-w-0 break-words text-slate-300">{name}</span><Count value={count} href={href(name)} label={`articles: ${name}`} />
      </li>)}
    </ul> : <p className="text-sm text-slate-400">No articles collected.</p>}
  </section>;
}

export default async function CollectionPage({ searchParams }: {
  searchParams: Promise<{ from?: string; to?: string; page?: string; by?: string; value?: string }>;
}) {
  const [project, params, global] = await Promise.all([getCurrentProject(), searchParams, getAgilitasScope()]);
  if (!project) return <EmptyState message="Choose a project to see its collection breakdown." />;
  const { from, to, invalid } = global ? { from: new Date(global.from), to: new Date(global.to), invalid: false } : collectionRange(params.from, params.to);
  const fromValue = from.toISOString().slice(0, 16);
  const toValue = to.toISOString().slice(0, 16);
  const report = invalid ? null : await collectedCoverage(project, from, to, global?.source);
  const rows = report?.rows ?? [];
  const groupOf: Record<string, (row: typeof rows[number]) => string> = {
    outlets: ({ publication }) => publication,
    connectors: ({ source }) => sourceLabel(source),
    countries: ({ country }) => country ? countryName(country) : 'Unknown',
    events: ({ event }) => event?.title ?? 'No current event group',
    lead: ({ lead }) => lead ? one8LeadLabels[lead] : 'Other collected articles',
  };
  const by = params.by && Object.hasOwn(groupOf, params.by) && params.value ? params.by : undefined;
  const shown = by ? rows.filter((row) => groupOf[by](row) === params.value) : rows;
  const pages = Math.max(1, Math.ceil(shown.length / pageSize));
  const page = Math.min(positiveId(params.page) ?? 1, pages);
  const recordsHref = (extra: Record<string, string>) => `/media/collection?${new URLSearchParams({
    ...(global ? Object.fromEntries(agilitasParams(global)) : { from: fromValue, to: toValue }), ...extra })}#records`;
  const pageHref = (n: number) => recordsHref({ ...(by ? { by, value: params.value! } : {}), page: String(n) });
  const group = (name: string) => (value: string) => recordsHref({ by: name, value });
  const counts = {
    outlets: countCollectionBy(rows, groupOf.outlets),
    connectors: countCollectionBy(rows, groupOf.connectors),
    countries: countCollectionBy(rows, groupOf.countries),
    events: countCollectionBy(rows, groupOf.events),
    lead: countCollectionBy(rows, groupOf.lead),
  };

  return <>
    <PageHeader title="Collection breakdown" subtitle={`${project.name} · Articles first collected in the selected window`} />
    <div className="mb-4 flex flex-wrap gap-4 text-sm">
      <Link href="/media/review" className="text-sky-300 hover:underline">Coverage review</Link>
      <Link href="/media/intelligence" className="text-sky-300 hover:underline">PR Intelligence</Link>
      <Link href="/media/collection" className="text-sky-300 hover:underline">Last 24 hours</Link>
    </div>
    {!global && <form action="/media/collection" className="panel mb-4 flex flex-wrap items-end gap-3 p-4">
      <label className="text-xs text-slate-300">Collected from (UTC)
        <input type="datetime-local" name="from" defaultValue={fromValue} required className={`${fieldClass} mt-1`} />
      </label>
      <label className="text-xs text-slate-300">Collected before (UTC)
        <input type="datetime-local" name="to" defaultValue={toValue} required className={`${fieldClass} mt-1`} />
      </label>
      <button className={buttonClass}>Show breakdown</button>
    </form>}
    {invalid ? <EmptyState message="Enter a valid UTC date range of 90 days or fewer." /> : report && <>
      <div className="grid gap-3 sm:grid-cols-3">
        {[
          ['New article records', rows.length], ['Unique articles in this collection', report.unique], ['Publications identified', counts.outlets.filter(({ name }) => name !== 'Unknown publication').length],
        ].map(([label, count]) => <div className="panel p-4" key={label}>
          <p className="text-xs text-slate-400">{label}</p><p className="text-2xl font-semibold tabular-nums">{count}</p>
        </div>)}
      </div>
      <p className="my-3 text-xs text-slate-400">Breakdowns use collected records, including copies from different sources. Country reflects source metadata. Event groups reflect current Listening coverage.</p>
      <div className="grid gap-3 lg:grid-cols-3">
        <Breakdown title="By publication" rows={counts.outlets} href={group('outlets')} />
        <div className="space-y-3">
          <Breakdown title="By recorded source" rows={counts.connectors} href={group('connectors')} />
          <Breakdown title="By source country" rows={counts.countries} href={group('countries')} />
        </div>
        <div className="space-y-3">
          <Breakdown title="By event group" rows={counts.events} href={group('events')} />
          {report.one8 && <Breakdown title="Who leads one8 coverage?" rows={counts.lead} href={group('lead')} />}
        </div>
      </div>
      {rows.length > 0 && <section id="records" className="panel mt-4 scroll-mt-4 p-4">
        <h2 className="mb-2 text-sm font-semibold">{by ? `${shown.length} article ${shown.length === 1 ? 'record' : 'records'} · ${params.value}` : 'Article records'}
          {by && <Link href={recordsHref({})} className="ml-3 text-xs font-normal text-sky-300 hover:underline">Show all {rows.length}</Link>}</h2>
        <ul className="divide-y divide-white/10">
          {shown.slice((page - 1) * pageSize, page * pageSize).map((row) => {
            const url = webUrl(row.url);
            const title = row.title || row.content.slice(0, 140) || 'Untitled article';
            return <li key={row.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
              <div>
                {url ? <a href={url} target="_blank" rel="noreferrer" className="text-sm text-sky-300 hover:underline">{title}</a>
                  : <p className="text-sm">{title}</p>}
                <p className="text-xs text-slate-400">{row.publication} · {sourceLabel(row.source)} · Collected {utc.format(row.fetchedAt)} UTC · Published {utc.format(row.publishedAt)} UTC</p>
              </div>
              <div className="flex gap-3 text-xs">
                {row.event && <Link href={`/listening?coverage=events&event=${row.event.id}#event-${row.event.id}`} className="text-sky-300 hover:underline">View event</Link>}
                <Link href={`/media/review?article=${row.id}`} className="text-sky-300 hover:underline">Review</Link>
              </div>
            </li>;
          })}
        </ul>
        {pages > 1 && <nav aria-label="Article record pages" className="mt-4 flex justify-between text-sm text-slate-400">
          {page > 1 ? <Link href={pageHref(page - 1)} className="text-sky-300">Previous</Link> : <span />}
          <span>Page {page} of {pages}</span>
          {page < pages ? <Link href={pageHref(page + 1)} className="text-sky-300">Next</Link> : <span />}
        </nav>}
      </section>}
    </>}
  </>;
}
