import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { EmptyState, PageHeader } from '@/components/ui';
import { IntelligenceFilters } from '@/components/intelligence-filters';
import { resolveIntelligenceContext } from '@/lib/intelligence-context';
import { intelligenceFacets, getIntelligenceOverview, baselines, intelligenceMetric, intelligenceMetrics } from '@/lib/intelligence-query';
import { intelligenceHref, type IntelligenceParams, type IntelligenceScope } from '@/lib/intelligence-scope';
import { sourceLabel } from '@/lib/source-label';

export const metadata = { title: 'Brand intelligence' };
const integer = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const points = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1, signDisplay: 'exceptZero' });
const series = { volume: 'Volume', sentiment: 'Sentiment', source: 'Source', topic: 'Topic' };

export default async function IntelligencePage({ searchParams }: { searchParams: Promise<IntelligenceParams> }) {
  const context = await resolveIntelligenceContext(await searchParams);
  if (!context) return <EmptyState message="This brand workspace is unavailable. Select a brand you can access." />;
  const { project, scope } = context;
  const [data, facets, compared] = await Promise.all([getIntelligenceOverview(context), intelligenceFacets(context), baselines(context)]);
  const coverage = data.find(({ section }) => section === 'coverage');
  const freshness = data.find(({ section }) => section === 'freshness')?.label;
  const metrics = data.filter(({ section }) => section === 'metric');
  const byTime = data.filter(({ section }) => section === 'time').sort((a, b) => a.label.localeCompare(b.label));
  const timelineMax = Math.max(1, ...byTime.map((row) => row.value ?? 0));
  const evidence = (overrides: Record<string, string | undefined> = {}) => intelligenceHref('/intelligence/evidence', scope, overrides);

  return <>
    <PageHeader title="Brand intelligence" subtitle={project.name} />
    <IntelligenceFilters scope={scope} accounts={context.accounts} facets={facets} />
    <div className="mb-4 flex flex-wrap justify-between gap-2 text-xs text-slate-400">
      <p>{scope.start} to {scope.end} IST · Compared with {scope.previousStart} to {scope.previousEnd}{scope.end === scope.today ? ' · Today is in progress' : ''}</p>
      <p>{freshness ? `Latest matching collection ${freshness} IST` : 'Collection timestamp unavailable'}</p>
    </div>
    <section aria-label="Intelligence metrics" className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {metrics.map((row) => {
        const key = intelligenceMetric(row.label)!;
        const metric = intelligenceMetrics[key];
        const available = key !== 'audience' || context.instagramAccounts.length > 0 && scope.clock === 'published';
        const value = available ? row.value : null;
        const baseline = key === 'videos' ? compared.video : compared.base;
        const previous = available && baseline && coverage?.previous && (row.previous !== 0 || key === 'sentiment') ? row.previous : null;
        const delta = value != null && previous != null ? value - previous : null;
        return <Link key={key} href={evidence({ metric: key })} className="panel group flex min-h-36 flex-col gap-1.5 p-4 hover:border-sky-400/40">
          <span className="flex items-start justify-between gap-2 text-xs font-medium text-slate-300">{metric.label}<ArrowUpRight className="size-3.5 shrink-0 text-sky-300" /></span>
          <span className="text-2xl font-semibold tabular-nums text-slate-100">{value == null ? '—' : metric.unit === 'points' ? points.format(value) : integer.format(value)}</span>
          <span className="text-xs text-slate-400">{available ? delta == null ? 'No baseline yet' : `${points.format(delta)}${metric.unit === 'points' ? ' pts' : ''} vs previous` : 'Data unavailable in this scope'}</span>
          <span className="text-xs leading-relaxed text-slate-400">{metric.definition}</span>
        </Link>;
      })}
    </section>
    <section className="panel mb-5 p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Activity over time</h2>
        <nav aria-label="Time series dimension" className="flex flex-wrap gap-1 text-xs">
          {Object.entries(series).map(([value, label]) => <Link key={value} href={intelligenceHref('/intelligence', scope, { timeline: value })}
            aria-current={scope.timeline === value ? 'page' : undefined}
            className={`rounded-md px-2.5 py-1.5 ${scope.timeline === value ? 'bg-sky-400/15 text-sky-200' : 'text-slate-400 hover:bg-white/5'}`}>{label}</Link>)}
        </nav>
      </div>
      {byTime.length ? <div className="max-h-[520px] space-y-1 overflow-y-auto">
        {byTime.map((row) => {
          const [point, ...parts] = row.label.split('|');
          const detail = parts.join('|');
          const dimension = scope.timeline === 'volume' ? undefined : scope.timeline;
          const display = dimension === 'source' ? sourceLabel(detail) : detail;
          return <Link key={row.label} href={evidence({ point, ...(dimension ? { [dimension]: detail } : {}) })}
            className="grid grid-cols-[minmax(7rem,15rem)_1fr_2.5rem] items-center gap-3 rounded-md px-2 py-1.5 text-xs hover:bg-white/5">
            <span className="min-w-0 truncate" title={display}>{point}{display ? ` · ${display}` : ''}</span>
            <span className="h-2 rounded bg-white/5" aria-hidden="true"><span className="block h-full rounded bg-sky-400/70" style={{ width: `${100 * (row.value ?? 0) / timelineMax}%` }} /></span>
            <span className="text-right tabular-nums">{integer.format(row.value ?? 0)}</span>
          </Link>;
        })}
      </div> : <p className="text-sm text-slate-400">No matching evidence for this period.</p>}
    </section>
    <div className="grid gap-3 lg:grid-cols-3">
      <Breakdown title="Sources" field="source" rows={data} scope={scope} />
      <Breakdown title="Sentiment" field="sentiment" rows={data} scope={scope} />
      <Breakdown title="Topics" field="topic" rows={data} scope={scope} />
    </div>
  </>;
}

function Breakdown({ title, field, rows, scope }: {
  title: string; field: 'source' | 'sentiment' | 'topic'; rows: Awaited<ReturnType<typeof getIntelligenceOverview>>; scope: IntelligenceScope;
}) {
  const entries = rows.filter(({ section }) => section === field).sort((a, b) => (b.value ?? 0) - (a.value ?? 0) || a.label.localeCompare(b.label)).slice(0, 15);
  return <section className="panel p-4">
    <h2 className="mb-2 font-semibold">{title}</h2>
    {!entries.length ? <p className="text-sm text-slate-400">No evidence for this breakdown.</p> : <ul className="divide-y divide-white/5">
      {entries.map(({ label, value }) => <li key={label}>
        <Link href={intelligenceHref('/intelligence/evidence', scope, { [field]: label })}
          className="flex items-center justify-between gap-3 py-2 text-sm text-slate-300 hover:text-sky-200">
          <span className={field === 'sentiment' ? 'capitalize' : undefined}>{field === 'source' ? sourceLabel(label) : label}</span>
          <span className="tabular-nums">{value == null ? '—' : integer.format(value)}</span>
        </Link>
      </li>)}
    </ul>}
  </section>;
}
