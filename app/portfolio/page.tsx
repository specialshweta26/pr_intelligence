import Link from 'next/link';
import { Plus } from 'lucide-react';
import { EmptyState, PageHeader } from '@/components/ui';
import { Count, Delta, EvidenceList, HandleTable, Highlights, NetSentiment, Section, ToneBar, fmt, link, sideColors, sideKeys, sideLabels } from '@/components/insight-kit';
import { TrendChart } from '@/components/trend-chart';
import { SubmitButton } from '@/components/submit-button';
import { getCurrentUser, isAdmin } from '@/lib/auth';
import { chartEvents } from '@/lib/calendar';
import { requestScope } from '@/lib/intelligence-context';
import { intelligenceHref, type IntelligenceParams } from '@/lib/intelligence-scope';
import { brandSnapshot, highlights, portfolioProjects } from '@/lib/portfolio';
import { sourceLabel } from '@/lib/source-label';
import { themeLabel, themes } from '@/lib/themes';
import { trendPoints } from '@/lib/trend';
import { setPortfolioBrand } from './actions';

export const metadata = { title: 'All brands' };
const brandColors = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#9085e9'];

export default async function PortfolioPage({ searchParams }: { searchParams: Promise<IntelligenceParams> }) {
  const [params, user, { shown, hidden }] = await Promise.all([searchParams, getCurrentUser(), portfolioProjects()]);
  // Every brand is on this page, so a source or brand picked elsewhere must not narrow it.
  const scope = { ...await requestScope({ ...params }), source: undefined, kind: undefined, account: undefined, theme: undefined, topic: undefined, sentiment: undefined, q: undefined, basis: undefined, language: undefined, country: undefined, author: undefined };
  const brands = (await Promise.all(shown.map((project) => brandSnapshot(project, scope)))).filter((brand) => brand !== null);
  const admin = isAdmin(user) && process.env.DEMO_MODE !== '1';
  const to = (brand: number | undefined, path: string, filters: Record<string, string | undefined> = {}) => intelligenceHref(path, { ...scope, brand }, filters);
  const evidence = (brand: number, filters: Record<string, string | undefined> = {}) => to(brand, '/intelligence/evidence', filters);
  const handleHref = (brand: number, key: string) => `${to(brand, '/social-accounts', { handle: key })}#account-detail`;
  const title = process.env.AGILITAS_ORGANIZATION_NAME?.trim() || 'All brands';
  if (!brands.length) return <><PageHeader title={title} /><EmptyState message="No brands yet. Create a listening project for each brand." /></>;

  const allHighlights = brands.map((brand) => highlights(brand, {
    evidence: (filters) => evidence(brand.project.id, filters), accounts: `${to(brand.project.id, '/social-accounts')}#add-account`,
  }, themeLabel));
  // Take one statement per brand in turn, so one busy brand cannot fill the list.
  const stands = [0, 1, 2].flatMap((index) => allHighlights.flatMap((list) => list[index] ?? [])).slice(0, 6);
  const points = trendPoints(scope, brands.map((brand) => ({ key: String(brand.project.id), rows: brand.slots,
    href: (evidenceFrom, evidenceTo) => evidence(brand.project.id, { evidenceFrom, evidenceTo }) })));
  const events = (await Promise.all(brands.map((brand) => chartEvents(brand.project.id, scope, (filters) => evidence(brand.project.id, filters), brand.name)))).flat()
    .sort((a, b) => a.day.localeCompare(b.day));
  const themeRows = themes.map(({ id, label }) => ({ id, label, cells: brands.map((brand) => brand.themes.find((theme) => theme.label === id)) }))
    .map((row) => ({ ...row, total: row.cells.reduce((sum, cell) => sum + (cell?.items ?? 0), 0) }))
    .filter(({ total }) => total > 0).sort((a, b) => Number(a.id === 'other') - Number(b.id === 'other') || b.total - a.total);
  const themeMax = Math.max(1, ...themeRows.flatMap(({ cells }) => cells.map((cell) => cell?.items ?? 0)));
  const sourceRows = [...new Set(brands.flatMap((brand) => brand.sources.map(({ label }) => label)))]
    .map((source) => ({ source, cells: brands.map((brand) => brand.sources.find(({ label }) => label === source)) }))
    .map((row) => ({ ...row, total: row.cells.reduce((sum, cell) => sum + (cell?.items ?? 0), 0) })).sort((a, b) => b.total - a.total);
  const newest = (side: 'articles' | 'posts' | 'videos') => brands.flatMap((brand) => brand[side].map((row) => ({ ...row, brand: brand.name })))
    .sort((a, b) => new Date(b.published_at).valueOf() - new Date(a.published_at).valueOf()).slice(0, 8);
  const handles = brands.flatMap((brand) => brand.handles.map((handle) => ({ ...handle, brand: brand.name, brandId: brand.project.id })));
  const brandOf = (handle: { brand?: string; key: string }) => handles.find((entry) => entry.key === handle.key && entry.brand === handle.brand)!.brandId;

  return <>
    <PageHeader title={title} subtitle={`PR and social across ${brands.length} ${brands.length === 1 ? 'brand' : 'brands'} · ${scope.start} to ${scope.end} IST. Click any number to see its sources.`} />
    <Highlights items={stands} />

    <div className="mb-5 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      {brands.map((brand, index) => {
        const id = brand.project.id;
        return <section key={id} className="panel flex flex-col gap-3 p-4">
          <div className="flex items-center gap-2">
            <span className="size-2.5 rounded-full" style={{ background: brandColors[index % brandColors.length] }} />
            <h2 className="text-lg font-semibold"><Link href={to(id, '/')} className="hover:text-sky-300">{brand.name}</Link></h2>
            <Link href={to(id, '/')} className={`ml-auto text-xs ${link}`}>Open brand →</Link>
          </div>
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {sideKeys.map((side) => <div key={side}>
              <dt className="flex items-center gap-1.5 text-xs text-slate-400"><span className="size-1.5 rounded-full" style={{ background: sideColors[side] }} />{sideLabels[side]}</dt>
              <dd className="text-xl font-semibold"><Count value={brand[side].items} href={evidence(id, { kind: side })} label={`${brand.name} ${sideLabels[side]} items`} /></dd>
            </div>)}
          </dl>
          <div>
            <p className="mb-1.5 flex items-baseline justify-between gap-2 text-sm"><NetSentiment tally={brand.all} /><span><Delta current={brand.compared.items} previous={brand.compared.previous} baseline={brand.baseline} />{brand.baseline && brand.comparedWithoutVideo && <span className="text-xs text-slate-400" title="YouTube has not been searched for enough of the previous period yet."> without YouTube</span>}</span></p>
            <ToneBar tally={brand.all} label={brand.name} href={(sentiment) => evidence(id, { sentiment })} />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {brand.themes.filter(({ label }) => label !== 'other').slice(0, 3).map((theme) => <Link key={theme.label} href={evidence(id, { theme: theme.label })}
              className="rounded-full bg-white/5 px-2.5 py-1 text-xs text-slate-200 hover:bg-sky-500/15 hover:text-sky-200">{themeLabel(theme.label)} <span className="tabular-nums text-slate-400">{fmt(theme.items)}</span></Link>)}
          </div>
          <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-white/5 pt-2 text-xs">
            {brand.handles.map((handle) => <Link key={handle.key} href={handleHref(id, handle.key)} className={link}>{handle.label}</Link>)}
            <Link href={`${to(id, '/social-accounts')}#add-account`} className="inline-flex items-center gap-1 text-slate-400 hover:text-sky-300"><Plus className="size-3" />{brand.handles.length ? 'Add handle' : 'Connect a handle'}</Link>
          </div>
        </section>;
      })}
      {admin && <Link href="/settings?p=new&type=listening" className="flex min-h-40 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-white/15 p-4 text-center text-sm text-slate-300 hover:border-sky-400/50 hover:text-sky-200">
        <Plus className="size-5" />Add a brand<span className="text-xs text-slate-400">Each brand is a listening project with its own queries and handles.</span></Link>}
    </div>

    <div className="mb-5"><TrendChart title={scope.start === scope.end ? 'Mentions by hour' : 'Mentions by day'} points={points}
      series={brands.map((brand, index) => ({ key: String(brand.project.id), label: brand.name, color: brandColors[index % brandColors.length] }))}
      comparison={brands.every(({ baseline, comparedWithoutVideo }) => baseline && !comparedWithoutVideo) ? `${scope.previousStart} to ${scope.previousEnd}` : null} events={events} /></div>

    <Section className="mb-5" title="Themes by brand" note="Items that mention each theme. One item can belong to several." action={<Link href={to(undefined, '/themes')} className={link}>Explore themes</Link>}>
      <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-sm">
        <thead className="text-xs text-slate-400"><tr><th scope="col" className="py-1.5 pr-3 text-left font-medium">Theme</th>
          {brands.map((brand) => <th key={brand.project.id} scope="col" className="px-1 font-medium">{brand.name}</th>)}</tr></thead>
        <tbody>{themeRows.map((row) => <tr key={row.id}>
          <th scope="row" className="py-0.5 pr-3 text-left font-normal text-slate-200">{row.label}</th>
          {row.cells.map((cell, index) => <td key={brands[index].project.id} className="p-0.5">
            {cell ? <Link href={evidence(brands[index].project.id, { theme: row.id })} title={`${fmt(cell.positive)} positive · ${fmt(cell.neutral)} neutral · ${fmt(cell.negative)} negative`}
              className="flex items-center justify-center gap-1.5 rounded-md py-1.5 tabular-nums text-slate-100 ring-sky-400/60 hover:ring-2" style={{ background: `rgba(57, 135, 229, ${0.08 + 0.5 * cell.items / themeMax})` }}>
              {fmt(cell.items)}{cell.negative > 0 && <span className="text-xs text-red-300">{fmt(cell.negative)} neg</span>}</Link>
              : <span className="flex justify-center rounded-md bg-white/[0.02] py-1.5 text-slate-500">0</span>}
          </td>)}
        </tr>)}</tbody>
      </table></div>
    </Section>

    <Section className="mb-5" title="Owned social handles" note="Posts published in this period, with the latest counters. Audience tone covers comments, replies and mentions on Instagram." action={<Link href={to(brands[0].project.id, '/social-accounts')} className={link}>Manage handles</Link>}>
      {handles.length ? <HandleTable handles={handles} detail={(handle) => handleHref(brandOf(handle), handle.key)}
        tone={(handle, sentiment) => evidence(brandOf(handle), { account: handle.identifier, sentiment, market: 'all' })} /> : <p className="text-sm text-slate-400">No handles are connected yet.</p>}
    </Section>

    <div className="mb-5 grid gap-5 lg:grid-cols-2 xl:grid-cols-3">
      <Section title="Latest news coverage" note="Opens the original article"><EvidenceList rows={newest('articles')} brand empty="No articles in this period." /></Section>
      <Section title="Latest social posts" note="Opens the original post"><EvidenceList rows={newest('posts')} brand empty="No posts in this period." /></Section>
      <Section title="Latest YouTube videos" note="Opens the video on YouTube" className="lg:col-span-2 xl:col-span-1"><EvidenceList rows={newest('videos')} brand empty="No videos in this period." /></Section>
    </div>

    <Section title="Where the conversation comes from">
      <div className="overflow-x-auto"><table className="w-full text-sm">
        <thead className="border-b border-white/10 text-xs text-slate-400"><tr><th scope="col" className="py-2 text-left font-medium">Source</th>
          {brands.map((brand) => <th key={brand.project.id} scope="col" className="px-3 text-right font-medium">{brand.name}</th>)}</tr></thead>
        <tbody className="divide-y divide-white/5">{sourceRows.map(({ source, cells }) => <tr key={source}>
          <th scope="row" className="py-1.5 text-left font-normal text-slate-200">{sourceLabel(source)}</th>
          {cells.map((cell, index) => <td key={brands[index].project.id} className="px-3 text-right"><Count value={cell?.items ?? 0} href={evidence(brands[index].project.id, { source })} label={`${brands[index].name} items from ${sourceLabel(source)}`} /></td>)}
        </tr>)}</tbody>
      </table></div>
    </Section>

    {admin && <details className="mt-5 text-sm text-slate-400"><summary className="cursor-pointer">Choose which projects appear here</summary>
      <ul className="mt-2 flex flex-wrap gap-2">{[...shown.map((project) => ({ project, on: true })), ...hidden.map((project) => ({ project, on: false }))].map(({ project, on }) =>
        <li key={project.id}><form action={setPortfolioBrand} className="flex items-center gap-2 rounded-lg bg-white/5 px-3 py-1.5">
          <input type="hidden" name="projectId" value={project.id} /><input type="hidden" name="show" value={on ? '0' : '1'} />
          <span className={on ? 'text-slate-200' : ''}>{project.name}</span>
          <SubmitButton pendingLabel="Saving…" className={link}>{on ? 'Hide' : 'Show'}<span className="sr-only"> {project.name}</span></SubmitButton>
        </form></li>)}</ul></details>}
  </>;
}
