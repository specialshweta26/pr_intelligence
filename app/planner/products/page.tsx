import Link from 'next/link';
import { RelationForm, HiddenFields } from '@/app/media/relation-form';
import { stamp } from '@/app/youtube/parts';
import { fmt, link, Section } from '@/components/insight-kit';
import { EmptyState, PageHeader } from '@/components/ui';
import { brandName } from '@/lib/brand-name';
import { getCurrentProject } from '@/lib/data';
import { workspaceOf } from '@/lib/marketing/access';
import { rupees } from '@/lib/marketing/metrics';
import { rankProducts, type Screened } from '@/lib/marketing/products';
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
  return <div className="space-y-5">{head}
    {settings.dataMode === 'sample' && <SampleNote />}
    {!products.length ? <Section title="No products yet"><p className="text-sm text-slate-300">Connect Sales & Stock and read the products in the <Link href={setup} className={link}>workspace setup</Link>.</p></Section> : <>
      <Section title={`Worth promoting (${ready.length})`} note={`Stock as of ${asOf ? stamp.format(new Date(asOf)) : 'unknown'} IST${readAt ? `, read ${stamp.format(new Date(readAt))}` : ''}. Ordered by the money tied up in extra stock. Extra means more than ${rules.targetWeeks} weeks of sales.`}>
        {ready.length ? <ul className="grid gap-3 lg:grid-cols-2">{ready.slice(0, 40).map((item) => <Card key={item.product.article} item={item} projectId={project.id} canStart={actor.caps.has('creator')} />)}</ul> : <p className="text-sm text-slate-400">No product passes the rules today. The list below says why.</p>}</Section>
      <Section title={`Left out (${out.length})`} note="Rules decide this before anything is ranked. Change them in the workspace setup."><div className="max-h-[32rem] overflow-auto"><table className="w-full min-w-[560px] text-sm"><thead className="border-b border-white/10 text-left text-xs text-slate-400"><tr>{['Product', 'Can be sold', 'A week', 'Why it is left out'].map((label) => <th key={label} scope="col" className="py-2 pr-3 font-medium">{label}</th>)}</tr></thead>
        <tbody className="divide-y divide-white/5">{out.slice(0, 300).map(({ product, available, excluded }) => <tr key={product.article} className="align-top"><th scope="row" className="py-2 pr-3 text-left font-normal">{product.name}<span className="block text-xs text-slate-500">{product.article}</span></th>
          <td className="py-2 pr-3 tabular-nums">{fmt(available)}</td><td className="py-2 pr-3 tabular-nums">{product.weekly === null ? '—' : fmt(Math.round(product.weekly))}</td><td className="py-2 text-slate-300">{excluded.join(' ')}</td></tr>)}</tbody></table></div></Section></>}
    <DataSources projectId={project.id} name={name} sample={settings.dataMode === 'sample'} mayStart={actor.caps.has('administrator')} mayRead={actor.caps.has('administrator') || actor.caps.has('merchandising')} />
  </div>;
}

function Card({ item: { product, available, cover, excess, full, maxDiscount, reasons, unknown }, projectId, canStart }: { item: Screened; projectId: number; canStart: boolean }) {
  const facts: [string, string][] = [['Can be sold', fmt(available)], ['Sells a week', product.weekly === null ? '—' : fmt(Math.round(product.weekly))], ['Lasts', cover === null ? '—' : `${cover.toFixed(1)} weeks`], ['Extra', fmt(excess)], ['Price', rupees(product.price)], ['Earns per unit', rupees(full.contribution)], ['Largest discount', maxDiscount === null ? '—' : `${maxDiscount}%`]];
  return <li className="flex flex-col gap-3 rounded-lg border border-white/10 p-3">
    <div><h3 className="font-medium text-slate-100">{product.name}</h3><p className="text-xs text-slate-400">{[product.category, product.article].filter(Boolean).join(' · ')}</p></div>
    <ul className="space-y-1 text-sm text-slate-200">{reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
    <dl className="grid grid-cols-3 gap-2 text-sm sm:grid-cols-4">{facts.map(([label, value]) => <div key={label}><dt className="text-xs text-slate-500">{label}</dt><dd className="tabular-nums text-slate-200">{value}</dd></div>)}</dl>
    {unknown.length > 0 && <p className="text-xs text-amber-200">Not known: {unknown.join(', ')}.</p>}
    {product.notes?.map((note) => <p key={note} className="text-xs text-slate-500">{note}</p>)}
    {canStart && <RelationForm action={startFromProduct} label="Start a campaign" secondary className="mt-auto space-y-1"><HiddenFields fields={{ projectId, article: product.article, reason: reasons.join(' ') }} /></RelationForm>}
  </li>;
}
