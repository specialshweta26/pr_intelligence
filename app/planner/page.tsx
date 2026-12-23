import Link from 'next/link';
import { desc, inArray } from 'drizzle-orm';
import { Suspense } from 'react';
import { RelationForm } from '@/app/media/relation-form';
import { fieldClass } from '@/app/media/relation-styles';
import { dayName } from '@/app/youtube/parts';
import { link, Section } from '@/components/insight-kit';
import { EmptyState, PageHeader } from '@/components/ui';
import { getAgilitasScope } from '@/lib/agilitas-scope-server';
import { getCurrentUser } from '@/lib/auth';
import { brandName } from '@/lib/brand-name';
import { GOALS, opportunities, type Goal } from '@/lib/campaign-planner';
import { getCurrentProject, getProjects } from '@/lib/data';
import { getDb } from '@/lib/db';
import { campaignPlans } from '@/lib/db/schema';
import { brandContext } from '@/lib/intelligence-context';
import { intelligenceScope, type IntelligenceScope } from '@/lib/intelligence-scope';
import { editorOf } from '@/lib/youtube/access';
import { startPlan } from './actions';
import { planState } from './parts';

export const metadata = { title: 'Campaign planner' };
export const dynamic = 'force-dynamic';

const GROUPS = { trust: 'Doubts and criticism worth answering.', awareness: 'Subjects people already care about.', demand: 'What people type into Google.' } as const;

export default async function PlannerPage() {
  const [project, given] = await Promise.all([getCurrentProject(), getAgilitasScope()]);
  if (!project) return <EmptyState message="Select a brand to plan a campaign." />;
  const chosen = given ?? intelligenceScope({});
  // Opportunities weigh every source against the others, so a source chosen on another page is not applied here.
  const scope = intelligenceScope({ brand: String(project.id), period: chosen.period, start: chosen.start, end: chosen.end, market: chosen.market });
  const name = brandName(project.name);
  const canEdit = Boolean(await editorOf(project.id));
  const hidden = { projectId: project.id, start: scope.start, end: scope.end, market: scope.market ?? '' };
  return <div className="space-y-5">
    <PageHeader title="Campaign planner" subtitle={`Find what is worth a campaign for ${name}, write a brief with a source for each claim, and see what changed.`} />
    <Plans />
    <Suspense key={JSON.stringify(hidden)} fallback={<div role="status" className="panel px-6 py-14 text-center text-sm text-slate-300">Looking through {name}’s coverage and searches…</div>}>
      <Opportunities project={project} scope={scope} canEdit={canEdit} hidden={hidden} />
    </Suspense>
    {canEdit && <details className="panel p-4"><summary className="cursor-pointer text-sm font-semibold">Start an empty brief for {name}</summary>
      <RelationForm action={startPlan} label="Start brief" className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,1fr)_12rem] [&>button]:w-fit">
        <Hidden values={hidden} />
        <label className="grid gap-1 text-xs text-slate-400">Campaign name<input name="name" required maxLength={160} className={fieldClass} /></label>
        <label className="grid gap-1 text-xs text-slate-400">Goal<select name="goal" className={fieldClass}>{Object.entries(GOALS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      </RelationForm></details>}
  </div>;
}

const Hidden = ({ values }: { values: Record<string, string | number> }) => Object.entries(values).map(([key, value]) => <input key={key} type="hidden" name={key} value={value} />);

/** The briefs of every brand this person can open. */
async function Plans() {
  const projects = await getProjects();
  const plans = projects.length ? await (await getDb()).select().from(campaignPlans).where(inArray(campaignPlans.projectId, projects.map(({ id }) => id))).orderBy(desc(campaignPlans.updatedAt)).limit(100) : [];
  if (!plans.length) return null;
  const today = intelligenceScope({ period: 'today' }).end;
  return <Section title="Campaigns" note="All brands, newest change first."><div className="overflow-x-auto"><table className="w-full min-w-[560px] text-sm">
    <thead className="border-b border-white/10 text-left text-xs text-slate-400"><tr>{['Campaign', 'Brand', 'Goal', 'Dates', 'Status'].map((label) => <th key={label} scope="col" className="py-2 pr-3 font-medium">{label}</th>)}</tr></thead>
    <tbody className="divide-y divide-white/5">{plans.map((plan) => <tr key={plan.id}>
      <th scope="row" className="max-w-80 py-2 pr-3 text-left font-normal"><Link href={`/planner/${plan.id}?rs=1&brand=${plan.projectId}`} className={link}>{plan.name}</Link></th>
      <td className="pr-3">{brandName(projects.find(({ id }) => id === plan.projectId)!.name)}</td><td className="pr-3">{GOALS[plan.goal as Goal]}</td>
      <td className="whitespace-nowrap pr-3 text-slate-400">{plan.startDate && plan.endDate ? `${dayName(plan.startDate)} to ${dayName(plan.endDate)}` : '—'}</td><td className="whitespace-nowrap">{planState(plan, today)}</td></tr>)}</tbody>
  </table></div></Section>;
}

async function Opportunities({ project, scope, canEdit, hidden }: { project: NonNullable<Awaited<ReturnType<typeof getCurrentProject>>>; scope: IntelligenceScope; canEdit: boolean; hidden: Record<string, string | number> }) {
  const user = await getCurrentUser();
  if (!user) return null;
  const { list, collected, searchDays, connected } = await opportunities(await brandContext(project, scope, user));
  const name = brandName(project.name);
  return <>
    <p className="text-xs text-slate-400">{dayName(scope.start)} to {dayName(scope.end)}. {searchDays ? `Google searches: ${dayName(searchDays.start)} to ${dayName(searchDays.end)}.` : connected ? 'Google has no figures for these dates yet.'
      : <>Google searches are not connected for {name}. <Link href={`/search/setup?rs=1&brand=${project.id}`} className={link}>Connect</Link></>} Found by fixed rules, not by AI. The rules cannot tell whether a campaign would work.</p>
    {!list.length && <EmptyState message={collected ? `Nothing in these dates stands out for ${name}. Try a longer period, or start an empty brief below.` : `No news, posts or comments about ${name} were collected for these dates, so nothing can stand out yet. You can still start an empty brief below.`} />}
    {(Object.keys(GROUPS) as (keyof typeof GROUPS)[]).map((goal) => { const group = list.filter((entry) => entry.goal === goal); return group.length > 0 && <Section key={goal} title={GOALS[goal]} note={GROUPS[goal]}>
      <ul className="grid gap-3 lg:grid-cols-2">{group.map((entry) => <li key={entry.key} className="flex flex-col gap-2 rounded-lg border border-white/10 p-3">
        <h3 className="font-medium text-slate-100">{entry.title}</h3><p className="text-sm text-slate-300">{entry.why}</p>
        <ul className="space-y-1 text-xs">{entry.proof.map(({ text, href }) => <li key={href}><Link href={href} className={link}>{text}</Link></li>)}</ul>
        {canEdit && <RelationForm action={startPlan} label="Start a brief" secondary className="mt-auto space-y-2 pt-1"><Hidden values={{ ...hidden, key: entry.key }} /></RelationForm>}
      </li>)}</ul></Section>; })}
  </>;
}
