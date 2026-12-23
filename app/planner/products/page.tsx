import Link from 'next/link';
import { RelationForm, HiddenFields } from '@/app/media/relation-form';
import { stamp } from '@/app/youtube/parts';
import { fmt, link, Section } from '@/components/insight-kit';
import { EmptyState, PageHeader } from '@/components/ui';
import { brandName } from '@/lib/brand-name';
import { getCurrentProject } from '@/lib/data';
import { searchOf, talkParams, type Found, type Page } from '@/lib/marketing/demand';
import { addCompared, ctr, type Compared, type Window } from '@/lib/search-console/report';
import { percent } from '@/lib/search-console/insights';
import { sourceLabel } from '@/lib/source-label';
import { isAdmin } from '@/lib/auth';
import { dayName } from '@/app/youtube/parts';
import { workspaceOf } from '@/lib/marketing/access';
import { rupees } from '@/lib/marketing/metrics';
import { codeOf, rankProducts, type Screened } from '@/lib/marketing/products';
import { rulesFor } from '@/lib/marketing/sample';
import { productsFor } from '@/lib/marketing/sources';
import { startFromProduct } from '../marketing-actions';
import { DataSources, PlannerTabs, SampleNote, WorkspaceOff } from '../parts';

export const metadata = { title: 'Products to promote' };
export const dynamic = 'force-dynamic';

export default async function ProductsPage() {
  const project = await getCurrentProject();
  if (!project) return <EmptyState message="Select a brand first." />;
  const work = await workspaceOf(project.id);
  const name = brandName(project.name);
  const head = <><PageHeader title="Products to promote" subtitle={`Which ${name} products are worth a campaign, from stock, sales, margin and what people talk about.`} /><PlannerTabs here="/planner/products" projectId={project.id} /></>;
  const setup = `/planner/setup?rs=1&brand=${project.id}`;
  if (!work?.settings.enabled || !work.actor.caps.size) return <div className="space-y-5">{head}<WorkspaceOff name={name} projectId={project.id} enabled={Boolean(work?.settings.enabled)} mayStart={Boolean(work?.actor.caps.has('administrator'))} what="This page ranks products by extra stock, sales, margin and what people talk about." /><DataSources projectId={project.id} name={name} sample /></div>;
  const now = new Date();
  const { settings, actor } = work;
  const { products, asOf, readAt } = await productsFor(project.id, settings.dataMode, now);
  const rules = rulesFor(settings.dataMode, settings.rules);
  const { ready, out } = rankProducts(products, rules, now);
  const live = settings.dataMode === 'live';
  const shown = ready.slice(0, 40);
  const search = live ? await searchOf(project.id, products.map(({ name }) => name)) : null;
  const own = isAdmin(work.user) || project.ownerId === work.user.id;
  return <div className="space-y-5">{head}
    {settings.dataMode === 'sample' && <SampleNote />}
    {!products.length ? <Section title="No products yet"><p className="text-sm text-slate-300">Connect Sales & Stock and read the products in the <Link href={setup} className={link}>workspace setup</Link>.</p></Section> : <>
      <Section title={`Worth promoting (${ready.length})`} note={`Stock as of ${asOf ? stamp.format(new Date(asOf)) : 'unknown'} IST${readAt ? `, read ${stamp.format(new Date(readAt))}` : ''}. The most extra stock comes first, valued at full price. Extra means more than ${rules.targetWeeks} weeks of sales.`}>
        <Meaning weeks={rules.targetWeeks} safety={rules.safety} />
        {ready.length ? <ul className="grid gap-3 lg:grid-cols-2">{shown.map((item) => <Card key={item.product.article} item={item} projectId={project.id} canStart={actor.caps.has('creator')}>{live && <Demand item={item} projectId={project.id} now={now} own={own} search={search} />}</Card>)}</ul> : <p className="text-sm text-slate-400">No product passes the rules today. The list below says why.</p>}</Section>
      <Section title={`Left out (${out.length})`} note="Rules decide this before anything is ranked. Change them in the workspace setup."><div className="max-h-[32rem] overflow-auto"><table className="w-full min-w-[560px] text-sm"><thead className="border-b border-white/10 text-left text-xs text-slate-400"><tr>{['Product', 'Can be sold', 'A week', 'Why it is left out'].map((label) => <th key={label} scope="col" className="py-2 pr-3 font-medium">{label}</th>)}</tr></thead>
        <tbody className="divide-y divide-white/5">{out.slice(0, 300).map(({ product, available, excluded }) => <tr key={product.article} className="align-top"><th scope="row" className="py-2 pr-3 text-left font-normal">{product.name}<span className="block text-xs text-slate-500">{rupees(product.price)} · {codeOf(product)}</span></th>
          <td className="py-2 pr-3 tabular-nums">{fmt(available)}</td><td className="py-2 pr-3 tabular-nums">{product.weekly === null ? '—' : fmt(Math.round(product.weekly))}</td><td className="py-2 text-slate-300">{excluded.join(' ')}</td></tr>)}</tbody></table></div></Section></>}
    <DataSources projectId={project.id} name={name} sample={settings.dataMode === 'sample'} mayStart={actor.caps.has('administrator')} mayRead={actor.caps.has('administrator') || actor.caps.has('merchandising')} />
  </div>;
}

function Card({ item: { product, available, cover, excess, full, maxDiscount, reasons, unknown }, projectId, canStart, children }: { item: Screened; projectId: number; canStart: boolean; children?: React.ReactNode }) {
  const facts: [string, string][] = [['Can be sold', fmt(available)], ['Sells a week', product.weekly === null ? '—' : product.weekly > 0 && product.weekly < 1 ? 'Under 1' : fmt(Math.round(product.weekly))], ['Lasts', cover === null ? '—' : cover > 104 ? 'Over 2 years' : `${cover.toFixed(1)} weeks`], ['Extra', fmt(excess)], ['Price', rupees(product.price)], ['Earns per unit', rupees(full.contribution)], ['Largest discount', maxDiscount === null ? '—' : `${maxDiscount}%`]];
  return <li className="flex flex-col gap-3 rounded-lg border border-white/10 p-3">
    <div><h3 className="font-medium text-slate-100">{product.name}</h3><p className="text-xs text-slate-400">{[product.category, codeOf(product)].filter(Boolean).join(' · ')}</p></div>
    <ul className="space-y-1 text-sm text-slate-200">{reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
    <dl className="grid grid-cols-3 gap-2 text-sm sm:grid-cols-4">{facts.map(([label, value]) => <div key={label}><dt className="text-xs text-slate-500">{label}</dt><dd className="tabular-nums text-slate-200">{value}</dd></div>)}</dl>
    {children}
    {product.versions && product.versions.nearlyOut > 0 && <p className="text-xs text-amber-200">{fmt(product.versions.nearlyOut)} of its {fmt(product.versions.articles.length)} colours and sizes have under a week of stock.</p>}
    {unknown.length > 0 && <p className="text-xs text-amber-200">Not known: {unknown.join(', ')}.</p>}
    {product.notes?.map((note) => <p key={note} className="text-xs text-slate-500">{note}</p>)}
    {canStart && <RelationForm action={startFromProduct} label="Start a campaign" secondary className="mt-auto space-y-1"><HiddenFields fields={{ projectId, article: product.article, reason: reasons.join(' ') }} /></RelationForm>}
  </li>;
}

const COUNTED: Record<string, string> = { audience: 'comments and tags', article: 'articles' };
const count = (n: number) => Math.round(n).toLocaleString('en-IN');
const pathOf = (url: string) => { const { pathname, search } = new URL(url); return pathname + search; };

/** What people say and search about a product. Every figure opens what it counts. */
function Demand({ item: { product: { name, talk } }, projectId, now, own, search }: { item: Screened; projectId: number; now: Date; /** Comments are shown to the owner and admins only. */ own: boolean; search: { window: Window; found: Map<string, Found> } | null }) {
  const posts = (more: Record<string, string> = {}) => `/intelligence/evidence?${new URLSearchParams({ ...talkParams(projectId, now), q: name, ...more })}`;
  const google = (path: string, more: Record<string, string>) => `${path}?${new URLSearchParams({ rs: '1', brand: String(projectId), period: 'custom', start: search!.window.start, end: search!.window.end, ...more })}`;
  const found = search?.found.get(name);
  const all = found && [...found.products, ...found.collections];
  return <div className="space-y-3 rounded-lg bg-white/[0.03] p-3 text-sm">
    <div><h4 className="text-xs text-slate-400">What people say, last 28 days</h4>
      {!talk ? <p className="text-slate-400">Not counted: the name is too short or too common to search for.</p> : !talk.now ? <p className="text-slate-300">No mentions of the full name.</p> : <>
        <p>{own || !talk.by?.some(({ kind }) => kind === 'audience') ? <Link href={posts()} className={link}>{fmt(talk.now)} mention{talk.now === 1 ? '' : 's'}</Link> : <span className="text-slate-200">{fmt(talk.now)} mentions</span>}{talk.before === null ? <span className="text-xs text-slate-500"> · no earlier 28 days to compare with yet</span> : <span className="text-xs text-slate-400"> · {fmt(talk.before)} in the 28 days before</span>}</p>
        <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs">{talk.by?.map(({ kind, platform, count: items }) => { const text = `${sourceLabel(platform)}${COUNTED[kind] ? ` ${COUNTED[kind]}` : ''} ${fmt(items)}`;
          return <li key={`${kind}:${platform}`}>{kind === 'audience' && !own ? text : <Link href={posts({ kind, source: platform })} className={link}>{text}</Link>}</li>; })}</ul></>}</div>
    <div><h4 className="text-xs text-slate-400">Google Search{search ? `, ${dayName(search.window.start)} to ${dayName(search.window.end)}` : ''}</h4>
      {!search ? <p className="text-slate-400">Search Console is not connected for this brand, or has no complete day yet. <Link href={`/search/setup?rs=1&brand=${projectId}`} className={link}>Set up</Link></p>
        : !found || !all?.length && !found.searches.count ? <p className="text-slate-300">No page or search carries this name.</p> : <ul className="space-y-1.5">
          {found.collections.toSorted(byClicks).slice(0, 3).map((page) => <Line key={page.url} label={`Collection ${pathOf(page.url).replace('/collections/', '')}`} href={google('/search/pages', { url: page.url })} figures={page} window={search.window} />)}
          {found.products.length === 1 && <Line label="Product page" href={google('/search/pages', { url: found.products[0].url })} figures={found.products[0]} window={search.window} />}
          {found.products.length > 1 && <li><details><summary className="cursor-pointer"><span className="text-slate-200">{fmt(found.products.length)} product pages, all colours</span> <Figures of={addCompared(found.products)} window={search.window} /></summary>
            <ul className="mt-1.5 space-y-1.5 border-l border-white/10 pl-3">{found.products.toSorted(byClicks).slice(0, 8).map((page) => <Line key={page.url} label={pathOf(page.url).replace('/products/', '')} href={google('/search/pages', { url: page.url })} figures={page} window={search.window} />)}</ul></details></li>}
          {found.searches.count > 0 && <Line label={`${fmt(found.searches.count)} search${found.searches.count === 1 ? '' : 'es'} with this name`} href={google('/search/queries', { q: name.toLowerCase() })} figures={found.searches} window={search.window} />}</ul>}</div>
  </div>;
}
const byClicks = (a: Page, b: Page) => b.now.clicks - a.now.clicks || b.now.impressions - a.now.impressions;
const Line = ({ label, href, figures, window }: { label: string; href: string; figures: Compared; window: Window }) => <li className="break-words"><Link href={href} className={link}>{label}</Link> <Figures of={figures} window={window} /></li>;
const Figures = ({ of: { now, before }, window }: { of: Compared; window: Window }) => <span className="text-xs text-slate-400">{count(now.clicks)} clicks{window.compared ? ` (${count(before.clicks)} before)` : ''} · shown {count(now.impressions)} times · click rate {percent(ctr(now), 1)}{now.position === null ? '' : ` · position ${now.position.toFixed(1)}`}</span>;

function Meaning({ weeks, safety }: { weeks: number; safety: number }) {
  const rows: [string, string][] = [
    ['One product', 'All colours and sizes with the same name and price, added together. Colours sold at another price are a product of their own.'],
    ['Can be sold', `Units in stock, less ${safety} kept as safety stock. Shops are included.`], ['Sells a week', 'Units sold in the last 28 days, divided by 4.'], ['Lasts', 'Can be sold, divided by sells a week.'],
    ['Extra', `Units left over after ${weeks} weeks of sales at today’s speed. This is what a campaign could move.`], ['Price', 'Full price (MRP), with tax.'],
    ['Earns per unit', 'Price less tax, cost of goods, delivery and payment cost. Empty until tax and delivery cost are filled in under Workspace setup, Rules.'], ['Largest discount', 'The most you can take off and still keep the lowest margin allowed. Empty for the same reason.'],
    ['Mentions', 'Collected posts, videos, articles and comments with the product’s full name. All colours share one count.'], ['Clicks and shown', 'From Google Search Console: visits from Google, and how often the page was in the results. A page can be shown more than once for a search, so pages add up to more than the site’s total.'],
    ['Position', 'The average place in Google’s results. 1 is the top, so lower is better.']];
  return <details className="mb-4 text-sm"><summary className="cursor-pointer text-sky-300">What the numbers mean</summary><dl className="mt-2 grid gap-x-6 gap-y-2 md:grid-cols-2">{rows.map(([term, text]) => <div key={term}><dt className="font-medium text-slate-200">{term}</dt><dd className="text-slate-400">{text}</dd></div>)}</dl></details>;
}
