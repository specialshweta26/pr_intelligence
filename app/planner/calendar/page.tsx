import Link from 'next/link';
import { inArray } from 'drizzle-orm';
import { dayName } from '@/app/youtube/parts';
import { link, Section } from '@/components/insight-kit';
import { EmptyState, PageHeader } from '@/components/ui';
import { brandName } from '@/lib/brand-name';
import { CHANNELS, isChannel } from '@/lib/campaign-content';
import { getCurrentProject } from '@/lib/data';
import { getDb } from '@/lib/db';
import { marketingCampaigns } from '@/lib/db/schema';
import { workspaceOf } from '@/lib/marketing/access';
import { calendarOf, openCampaign } from '@/lib/marketing/campaigns';
import { clashes, STATUSES } from '@/lib/marketing/workflow';
import { intelligenceScope } from '@/lib/intelligence-scope';
import { PlannerTabs, WorkspaceOff } from '../parts';

export const metadata = { title: 'Campaign calendar' };
export const dynamic = 'force-dynamic';

const shift = (month: string, by: number) => { const date = new Date(`${month}-01T00:00:00Z`); date.setUTCMonth(date.getUTCMonth() + by); return date.toISOString().slice(0, 7); };
export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ month?: string | string[] }> }) {
  const [project, { month: asked }] = await Promise.all([getCurrentProject(), searchParams]);
  if (!project) return <EmptyState message="Select a brand first." />;
  const work = await workspaceOf(project.id);
  const name = brandName(project.name);
  const head = <><PageHeader title="Calendar" subtitle={`What goes out for ${name}, day by day, and what gets in the way.`} /><PlannerTabs here="/planner/calendar" projectId={project.id} /></>;
  if (!work?.settings.enabled || !work.actor.caps.size) return <div className="space-y-5">{head}<WorkspaceOff name={name} projectId={project.id} enabled={Boolean(work?.settings.enabled)} mayStart={Boolean(work?.actor.caps.has('administrator'))} what="This page shows every campaign by day, and warns when two clash." /></div>;
  const today = intelligenceScope({ period: 'today' }).end;
  const month = typeof asked === 'string' && /^20\d\d-(0[1-9]|1[0-2])$/.test(asked) ? asked : today.slice(0, 7);
  const all = await calendarOf(project.id, true);
  const heads = all.length ? await (await getDb()).select({ planId: marketingCampaigns.planId }).from(marketingCampaigns).where(inArray(marketingCampaigns.planId, all.map(({ planId }) => planId))) : [];
  const states = new Map(await Promise.all(heads.map(async ({ planId }) => [planId, (await openCampaign(work.actor, planId))!.status] as const)));
  const first = new Date(`${month}-01T00:00:00Z`);
  const days = Array.from({ length: new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate() }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
  const running = all.filter(({ startDate, endDate }) => startDate && endDate && startDate <= days.at(-1)! && endDate >= days[0]);
  const wrong = [...new Set(running.filter((one) => !one.finished).flatMap((one) => clashes(one, all.filter(({ sample, finished }) => sample === one.sample && !finished)).map((text) => `“${one.name}”: ${text}`)))];
  const href = (planId: number) => `/planner/${planId}${states.has(planId) ? '/workspace' : ''}?rs=1&brand=${project.id}`;
  const at = (to: string) => `/planner/calendar?rs=1&brand=${project.id}&month=${to}`;
  return <div className="space-y-5">{head}
    {wrong.length > 0 && <Section title="Clashes"><ul className="space-y-1 text-sm text-amber-200">{wrong.map((text) => <li key={text}>{text}</li>)}</ul></Section>}
    <Section title={new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(first)} action={<span className="flex gap-4"><Link href={at(shift(month, -1))} className={link}>Earlier</Link><Link href={at(shift(month, 1))} className={link}>Later</Link></span>}>
      <ol className="hidden grid-cols-7 gap-1 md:grid">{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((label) => <li key={label} aria-hidden className="px-1 text-xs text-slate-500">{label}</li>)}
        {days.map((day, i) => { const items = running.filter(({ startDate, endDate }) => startDate! <= day && endDate! >= day); return <li key={day} style={i === 0 ? { gridColumnStart: (first.getUTCDay() + 6) % 7 + 1 } : undefined} className={`min-h-24 min-w-0 rounded-md border p-1.5 text-xs ${day === today ? 'border-sky-400/60' : 'border-white/5'}`}><span className="text-slate-500">{Number(day.slice(8))}</span>
          {items.map((item) => <Link key={item.planId} href={href(item.planId)} className="mt-1 block rounded bg-sky-400/10 px-1.5 py-1 text-slate-200 hover:bg-sky-400/20"><span className="block truncate">{item.name}</span><Out item={item} day={day} /></Link>)}</li>; })}</ol>
      <ul className="space-y-3 md:mt-6">{running.map((item) => <li key={item.planId} className="text-sm"><Link href={href(item.planId)} className={link}>{item.name}</Link> <span className="text-slate-400">{dayName(item.startDate!)} to {dayName(item.endDate!)}{states.has(item.planId) ? ` · ${STATUSES[states.get(item.planId)!]}` : ''}{item.sample ? ' · made-up data' : ''}</span></li>)}</ul>
      {!running.length && <p className="text-sm text-slate-400">No campaign has dates in this month.</p>}
    </Section>
    <Section title="Without dates">{all.some(({ startDate }) => !startDate) ? <ul className="space-y-1 text-sm">{all.filter(({ startDate }) => !startDate).map(({ planId, name: title }) => <li key={planId}><Link href={href(planId)} className={link}>{title}</Link></li>)}</ul> : <p className="text-sm text-slate-400">Every campaign has dates.</p>}</Section>
  </div>;
}
function Out({ item, day }: { item: Awaited<ReturnType<typeof calendarOf>>[number]; day: string }) {
  const channels = [...new Set(item.pieces.filter((piece) => piece.day === day).map(({ channel }) => isChannel(channel) ? CHANNELS[channel].label : channel))];
  return channels.length ? <span className="block text-sky-200">{channels.join(', ')}</span> : null;
}
