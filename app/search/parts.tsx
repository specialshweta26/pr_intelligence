import Link from 'next/link';
import { EmptyState, PageHeader } from '@/components/ui';
import { dayName, stamp } from '@/app/youtube/parts';
import { agilitasDayCount, type AgilitasScope } from '@/lib/agilitas-scope';
import { getAgilitasScope } from '@/lib/agilitas-scope-server';
import { brandName } from '@/lib/brand-name';
import { getCurrentProject } from '@/lib/data';
import { intelligenceScope } from '@/lib/intelligence-scope';
import { keyAccounts } from '@/lib/search-console/api';
import type { Kind } from '@/lib/search-console/classify';
import type { Property } from '@/lib/search-console/collect';
import { percent } from '@/lib/search-console/insights';
import { ctr, growth, propertyOf, searchLink, windowOf, type Compared, type Figures, type Window } from '@/lib/search-console/report';

export const KIND_COLORS: Record<Kind, string> = { brand: '#3987e5', other: '#d95926', person: '#199e70', unrelated: '#94a3b8' };
export const count = (n: number | null | undefined) => n == null ? '—' : Math.round(n).toLocaleString('en-IN');
export const place = (n: number | null) => n === null ? '—' : n.toFixed(1);
export const rate = (figures: Figures) => percent(ctr(figures), 1);

const TABS = [['/search', 'Overview'], ['/search/queries', 'Queries'], ['/search/pages', 'Landing pages'], ['/search/impact', 'PR impact'], ['/search/setup', 'Setup']];
export function SearchTabs({ here, link }: { here: string; link?: (path: string) => string }) {
  return <nav aria-label="Google Search pages" className="mb-5 flex gap-1 overflow-x-auto border-b border-white/10">
    {TABS.map(([href, label]) => <Link key={href} href={link?.(href) ?? href} aria-current={here === href ? 'page' : undefined}
      className={`-mb-px shrink-0 border-b-2 px-3 py-2 text-sm ${here === href ? 'border-sky-400 text-slate-100' : 'border-transparent text-slate-400 hover:text-slate-200'}`}>{label}</Link>)}
  </nav>;
}

export type Ready = { project: { id: number; name: string }; name: string; scope: AgilitasScope; property: Property; window: Window; link: (path: string, more?: Record<string, string | undefined>) => string };

/** The brand, its dates and its property, or what to show instead when there is nothing to report yet. */
export async function openSearch(here: string, title: string, subtitle: string): Promise<{ ready: Ready; head: React.ReactNode } | { ready: null; body: React.ReactNode }> {
  const [project, given] = await Promise.all([getCurrentProject(), getAgilitasScope()]);
  if (!project) return { ready: null, body: <EmptyState message="Select a brand to see its Google searches." /> };
  const scope = given ?? intelligenceScope({});
  const name = brandName(project.name);
  const link: Ready['link'] = (path, more) => searchLink(path, project.id, scope, more);
  const property = await propertyOf(project.id);
  const window = property && windowOf(property, scope);
  const head = <><PageHeader title={title} subtitle={subtitle.replace('{brand}', name)} /><SearchTabs here={here} link={link} /></>;
  if (!property || !window) {
    const [text, action] = !property ? [`Search Console is not connected for ${name} yet. Its place is ready: add the property and a service account that can read it.`, `Connect ${name}`]
      : property.issue && !property.issue.startsWith('key: No key') ? [`Search Console could not be read: ${property.issue.replace(/^\w+: /, '')}`, 'Open setup']
        : !(await keyAccounts()).includes(property.account) ? [`${property.property} is set up. It needs the key file of ${property.account}.`, 'Add the key']
        : !property.readAt ? [`${property.property} is set up and waiting for its first reading.`, 'Open setup']
          : [`Google has no figures for these dates yet. Its last complete day is ${property.finalDay ? dayName(property.finalDay) : 'not known'}, and it runs two or three days behind.`, 'Open setup'];
    return { ready: null, body: <>{head}<section className="panel flex flex-col items-center gap-4 px-6 py-14 text-center"><p className="max-w-xl text-sm text-slate-300">{text}</p>
      <Link href={link('/search/setup')} className="rounded-lg bg-sky-500/80 px-3 py-1.5 text-sm font-medium text-white hover:bg-sky-500">{action}</Link></section></> };
  }
  return { ready: { project, name, scope, property, window, link }, head: <>{head}<Freshness property={property} window={window} scope={scope} /></> };
}

/** Which days the figures cover and how fresh they are. */
function Freshness({ property, window, scope }: { property: Property; window: Window; scope: AgilitasScope }) {
  const cut = window.days < agilitasDayCount(scope) && !window.preliminary;
  return <p className="mb-4 text-xs text-slate-400">
    {dayName(window.start)} to {dayName(window.end)}{window.preliminary ? ', preliminary: Google is still counting these days, so nothing is compared.' : window.compared ? `, against ${dayName(window.previousStart)} to ${dayName(window.previousEnd)}.` : '. No comparison: the days before have not all been read.'}
    {cut && ` Google’s last complete day is ${property.finalDay ? dayName(property.finalDay) : 'not known'}, so the period ends there.`}
    {window.unread > 0 && ` ${window.unread} of these ${window.days} days are not read yet.`}
    {property.readAt && ` Last read ${stamp.format(property.readAt)} IST.`} All countries; days are Google’s, in US Pacific time.
    {property.issue && <span className="text-amber-300"> Last reading stopped: {property.issue.replace(/^\w+: /, '')}</span>}
  </p>;
}

/** Growth against the period before, in the words of the figure. For positions, lower is better. */
export function Change({ row, of = 'impressions', window }: { row: Compared; of?: 'clicks' | 'impressions' | 'position'; window: Window }) {
  if (!window.compared) return <span className="text-xs text-slate-500">—</span>;
  if (of === 'position') {
    if (row.now.position === null || row.before.position === null) return <span className="text-xs text-slate-500">—</span>;
    const gain = row.before.position - row.now.position;
    return <span className="text-xs text-slate-300">{Math.abs(gain) < 0.05 ? 'steady' : `${Math.abs(gain).toFixed(1)} ${gain > 0 ? 'better' : 'worse'}`}</span>;
  }
  const change = growth(row.now[of], row.before[of]);
  if (change === null) return <span className="text-xs text-slate-400">{row.now[of] ? 'new' : '—'}</span>;
  return <span className="whitespace-nowrap text-xs text-slate-300">{change > 0 ? '▲' : change < 0 ? '▼' : '•'} {percent(Math.abs(change))}</span>;
}

/** Rows of clicks, impressions, click rate and position, each opening what it counts. */
export function FiguresTable({ head, rows, window, share }: { head: string; window: Window; rows: ({ key: string; label: React.ReactNode; href?: string } & Compared)[]; share?: number }) {
  return <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-sm">
    <thead className="border-b border-white/10 text-xs text-slate-400"><tr><th scope="col" className="py-2 text-left font-medium">{head}</th>
      {['Impressions', 'Change', ...(share ? ['Share'] : []), 'Clicks', 'Click rate', 'Position'].map((label) => <th key={label} scope="col" className="px-2 text-right font-medium">{label}</th>)}</tr></thead>
    <tbody className="divide-y divide-white/5">{rows.map((row) => <tr key={row.key}>
      <th scope="row" className="max-w-72 truncate py-1.5 pr-2 text-left font-normal text-slate-200">{row.href ? <Link href={row.href} className="hover:text-sky-300 hover:underline">{row.label}</Link> : row.label}</th>
      <td className="px-2 text-right tabular-nums">{count(row.now.impressions)}</td><td className="px-2 text-right"><Change row={row} window={window} /></td>
      {share ? <td className="px-2 text-right tabular-nums text-slate-400">{percent(row.now.impressions / share)}</td> : null}
      <td className="px-2 text-right tabular-nums">{count(row.now.clicks)}</td><td className="px-2 text-right tabular-nums">{rate(row.now)}</td><td className="px-2 text-right tabular-nums">{place(row.now.position)}</td>
    </tr>)}</tbody></table></div>;
}
