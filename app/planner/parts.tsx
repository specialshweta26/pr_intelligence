import Link from 'next/link';
import { fieldClass } from '@/app/media/relation-styles';
import { MEASURES } from '@/lib/campaign-results';

/** Where a campaign stands, from its dates alone. */
export function planState({ startDate, endDate }: { startDate: string | null; endDate: string | null }, today: string) {
  if (!startDate || !endDate) return 'Draft';
  return today < startDate ? 'Planned' : today <= endDate ? 'Running' : 'Finished';
}

const TABS = [['/planner', 'Campaigns'], ['/planner/new', 'Create campaign'], ['/planner/research', 'Research'], ['/planner/guide', 'Brand guide']];
export function PlannerTabs({ here, projectId }: { here: string; projectId: number }) {
  return <nav aria-label="Campaign planner pages" className="flex gap-1 overflow-x-auto border-b border-white/10">
    {TABS.map(([href, label]) => <Link key={href} href={`${href}?rs=1&brand=${projectId}`} aria-current={here === href ? 'page' : undefined}
      className={`-mb-px shrink-0 border-b-2 px-3 py-2 text-sm ${here === href ? 'border-sky-400 text-slate-100' : 'border-transparent text-slate-400 hover:text-slate-200'}`}>{label}</Link>)}
  </nav>;
}

export function TargetFields({ targets = {} }: { targets?: Record<string, number> }) {
  return <fieldset className="grid gap-3 sm:grid-cols-4"><legend className="mb-2 text-xs text-slate-400">Targets while it runs. Leave empty what you do not aim for.</legend>
    {Object.entries(MEASURES).map(([key, label]) => <label key={key} className="grid gap-1 text-xs text-slate-400">{label}<input name={`target_${key}`} inputMode="numeric" maxLength={15} defaultValue={targets[key] ?? ''} className={fieldClass} /></label>)}</fieldset>;
}
