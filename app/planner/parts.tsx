import Link from 'next/link';
import { HiddenFields, RelationForm } from '@/app/media/relation-form';
import { fieldClass } from '@/app/media/relation-styles';
import { link, Section } from '@/components/insight-kit';
import { EmptyState } from '@/components/ui';
import { connectedBrands } from '@/lib/attribution';
import { MEASURES } from '@/lib/campaign-results';
import { workspaceOf } from '@/lib/marketing/access';
import { productsFor, stockAccess } from '@/lib/marketing/sources';
import { refreshStock, saveSwitches, startLive } from './marketing-actions';

/** Where a campaign stands, from its dates alone. */
export function planState({ startDate, endDate }: { startDate: string | null; endDate: string | null }, today: string) {
  if (!startDate || !endDate) return 'Draft';
  return today < startDate ? 'Planned' : today <= endDate ? 'Running' : 'Finished';
}

const TABS = [['/planner', 'Campaigns'], ['/planner/new', 'Create campaign'], ['/planner/research', 'Research'], ['/planner/guide', 'Brand guide']];
const WORK_TABS = [['/planner/products', 'Products to promote'], ['/planner/calendar', 'Calendar']];
export async function PlannerTabs({ here, projectId }: { here: string; projectId: number }) {
  const work = await workspaceOf(projectId);
  // Always there, so people can find them: while the workspace is off, each page says so and offers to switch it on.
  const tabs = [...TABS, ...WORK_TABS, ...work && (work.settings.enabled && work.actor.caps.size || work.actor.caps.has('administrator')) ? [['/planner/setup', 'Workspace setup']] : []];
  return <nav aria-label="Campaign planner pages" className="flex gap-1 overflow-x-auto border-b border-white/10">
    {tabs.map(([href, label]) => <Link key={href} href={`${href}?rs=1&brand=${projectId}`} aria-current={here === href ? 'page' : undefined}
      className={`-mb-px shrink-0 border-b-2 px-3 py-2 text-sm ${here === href ? 'border-sky-400 text-slate-100' : 'border-transparent text-slate-400 hover:text-slate-200'}`}>{label}</Link>)}
  </nav>;
}

export function TargetFields({ targets = {} }: { targets?: Record<string, number> }) {
  return <fieldset className="grid gap-3 sm:grid-cols-4"><legend className="mb-2 text-xs text-slate-400">Targets while it runs. Leave empty what you do not aim for.</legend>
    {Object.entries(MEASURES).map(([key, label]) => <label key={key} className="grid gap-1 text-xs text-slate-400">{label}<input name={`target_${key}`} inputMode="numeric" maxLength={15} defaultValue={targets[key] ?? ''} className={fieldClass} /></label>)}</fieldset>;
}

/** Shown on everything built on made-up data, so nobody takes it for a real figure. */
export const SampleNote = ({ children }: { children?: React.ReactNode }) => <p role="note" className="rounded-lg border border-amber-400/40 bg-amber-400/10 px-3 py-2 text-sm text-amber-100"><strong>Made-up data.</strong> {children ?? 'The products, people and sales here are invented for trying the workspace. Nothing is sent to anyone.'}</p>;

/** What a workspace page shows while the workspace is off, or to someone without a role in it. */
export async function WorkspaceOff({ name, projectId, enabled, mayStart, what }: { name: string; projectId: number; enabled: boolean; mayStart: boolean; what: string }) {
  if (enabled) return <EmptyState message="You have no role in this brand’s marketing workspace. An admin can give you one." />;
  const { connected } = await stockAccess();
  return <Section title={`Not switched on for ${name} yet`}>
    <p className="text-sm text-slate-300">{what} {connected ? 'Sales & Stock is connected, so you can start with real products, or try it with made-up data' : 'Try it with made-up data first'}: nothing is sent to anyone, and the other pages stay as they are.</p>
    {mayStart && connected && <RelationForm action={startLive} label={`Read ${name}’s real products and switch on`} className="mt-4 space-y-2"><HiddenFields fields={{ projectId }} /></RelationForm>}
    {mayStart ? <RelationForm action={saveSwitches} label="Switch on with made-up data" secondary={connected} className="mt-4 space-y-2"><HiddenFields fields={{ projectId, enabled: 'on', dataMode: 'sample' }} /></RelationForm> : <p className="mt-3 text-sm text-slate-400">An admin or the brand’s owner can switch it on.</p>}
  </Section>;
}

/** Which system each figure comes from, whether it is connected, and where to see it. */
export async function DataSources({ projectId, name, sample, mayStart, mayRead }: { projectId: number; name: string; sample: boolean; mayStart?: boolean; mayRead?: boolean }) {
  const [stock, cdp, live] = await Promise.all([stockAccess(), connectedBrands(), productsFor(projectId, 'live', new Date())]);
  const to = (path: string) => `${path}?rs=1&brand=${projectId}`;
  const rows: [string, string, React.ReactNode][] = [
    ['Sales & Stock', !stock.connected ? 'Not connected' : !live.readAt ? 'Connected, products not read yet' : sample ? 'Read, but this brand is set to made-up data' : 'In use', <>Stock, price, sales and cost on this page and in “Offer and people” of each campaign. <Link href={to('/planner/setup')} className={link}>Set up</Link></>],
    ['Commerce CDP', cdp[projectId] ? 'Connected' : 'Not connected', <>First and last visit of each order, on <Link href={to('/attribution')} className={link}>Order attribution</Link>. Segment names and estimated sizes, in “Offer and people” of each campaign. The exact count of people with consent waits for the CDP team. <Link href={to('/attribution/setup')} className={link}>Set up</Link></>],
    ['News and social posts', 'Collected here', <>How much people talk about a product, on this page with real products.</>],
  ];
  return <Section title="Where the figures come from" note={sample ? `${name} shows made-up data now. Choose real products in the workspace setup once Sales & Stock is connected.` : undefined}>
    <dl className="grid gap-4 text-sm md:grid-cols-3">{rows.map(([source, state, use]) => <div key={source}><dt className="font-medium text-slate-100">{source}</dt><dd className="mt-0.5 text-xs text-sky-200">{state}</dd><dd className="mt-1 text-slate-400">{use}</dd></div>)}</dl>
    {stock.connected && (sample ? mayStart : mayRead) && <RelationForm action={sample ? startLive : refreshStock} label={sample ? 'Use real products instead' : 'Read the products again'} secondary className="mt-4 space-y-2"><HiddenFields fields={{ projectId }} /></RelationForm>}</Section>;
}
