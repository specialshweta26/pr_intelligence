import { randomUUID } from 'node:crypto';
import Link from 'next/link';
import { eq } from 'drizzle-orm';
import { notFound, redirect } from 'next/navigation';
import { Fragment, Suspense } from 'react';
import { HiddenFields, RelationForm } from '@/app/media/relation-form';
import { fieldClass } from '@/app/media/relation-styles';
import { dayName, stamp } from '@/app/youtube/parts';
import { CopyButton } from '@/components/copy-button';
import { fmt, link, Section } from '@/components/insight-kit';
import { PageHeader } from '@/components/ui';
import { aiProvider } from '@/lib/ai-provider';
import { agilitasParams } from '@/lib/agilitas-scope';
import { getAgilitasScope } from '@/lib/agilitas-scope-server';
import { guideOf } from '@/lib/brand-guide';
import { brandName } from '@/lib/brand-name';
import { workspaceOf } from '@/lib/marketing/access';
import { effectFor } from '@/lib/marketing/campaigns';
import { FIELDS, fixedScope, GOALS, lines, resultDays, type Field, type Goal } from '@/lib/campaign-planner';
import { sourcesOf } from '@/lib/campaign-content';
import { adResults, against, coverageResults, mentionResults, MEASURES, nextTest, orderResults, placementResults, searchResults, type Cell, type ResultRow, type Span } from '@/lib/campaign-results';
import { aiStatus } from '@/lib/claude';
import { getProjects } from '@/lib/data';
import { getDb } from '@/lib/db';
import { campaignContent, campaignPlans, marketingCampaigns } from '@/lib/db/schema';
import { getCampaignActivity, getCampaigns, getMediaContacts } from '@/lib/media-relations';
import { intelligenceScope } from '@/lib/intelligence-scope';
import { searchLink } from '@/lib/search-console/report';
import { editorOf } from '@/lib/youtube/access';
import { deletePlan, draftPlan, saveLesson, savePlan } from '../actions';
import { ContentPlan } from '../content';
import { DidItWork, NotYet } from '../did-it-work';
import { pitchesHref, PrWork, type Activity } from '../pr-work';
import { planState, TargetFields } from '../parts';

export const metadata = { title: 'Campaign' };
export const dynamic = 'force-dynamic';

type Plan = typeof campaignPlans.$inferSelect;
type Project = Awaited<ReturnType<typeof getProjects>>[number];
const AI_NAMES: Record<string, string> = { openai: 'OpenAI', anthropic: 'Anthropic', grok: 'xAI', azure: 'Azure OpenAI' };

export default async function PlanPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id < 1 || id > 2_147_483_647) notFound();
  const [[plan], projects, scope] = await Promise.all([(await getDb()).select().from(campaignPlans).where(eq(campaignPlans.id, id)), getProjects(), getAgilitasScope()]);
  const project = projects.find((entry) => entry.id === plan?.projectId);
  if (!plan || !project) notFound();
  // Choosing another brand in the bar leaves this brand's campaign.
  if (scope?.brand && scope.brand !== project.id) redirect(`/planner?${agilitasParams(scope)}`);
  const name = brandName(project.name);
  const [canEdit, ai, provider, guide, pieces] = await Promise.all([editorOf(project.id).then(Boolean), aiStatus(), aiProvider(), guideOf(project), getDb().then((db) => db.select().from(campaignContent).where(eq(campaignContent.planId, plan.id)))]);
  const work = await workspaceOf(project.id);
  const pr = (await getCampaigns(project.id)).find(({ planId }) => planId === plan.id);
  const [activity, contacts] = await Promise.all([pr ? getCampaignActivity(project.id, pr.id) : { pitches: [], placements: [] }, getMediaContacts(project.id)]);
  const [head] = await (await getDb()).select().from(marketingCampaigns).where(eq(marketingCampaigns.planId, plan.id));
  const live = head?.dataMode === 'live' && work?.settings.enabled && work.actor.caps.size > 0 ? head : null;
  const people = [...new Map(contacts.map(({ contact }) => [contact.identity, { id: contact.id, name: contact.name, outlet: contact.outlet }])).values()];
  const prHref = pr ? pitchesHref(project.id, pr.id) : '';
  const today = intelligenceScope({ period: 'today' }).end;
  const ids = { projectId: project.id, id: plan.id };
  const fields = Object.keys(FIELDS) as Field[];
  const dates = plan.startDate && plan.endDate ? `${dayName(plan.startDate)} to ${dayName(plan.endDate)}` : 'No dates yet';
  const copy = [`# ${plan.name}`, `${name} · ${GOALS[plan.goal as Goal]} · ${dates}`, plan.reason, ...fields.map((field) => `## ${FIELDS[field]}\n${plan[field] || '—'}`),
    ...plan.budget && canEdit ? [`## Budget\n${plan.budget}`] : [], ...plan.proof.length ? [`## Sources, counted ${stamp.format(plan.createdAt)} IST\n${plan.proof.map(({ text }, i) => `[${i + 1}] ${text}`).join('\n')}`] : []].filter(Boolean).join('\n\n');

  return <div className="space-y-5">
    <PageHeader title={plan.name} subtitle={`${name} · ${GOALS[plan.goal as Goal]} · ${dates} · ${planState(plan, today)}`} />
    <p className="flex flex-wrap gap-x-5 text-sm"><Link href={`/planner?rs=1&brand=${project.id}`} className={link}>All campaigns</Link>{work?.settings.enabled && work.actor.caps.size > 0 && <Link href={`/planner/${plan.id}/workspace?rs=1&brand=${project.id}`} className={link}>Product, offer, ideas, sign-off and results</Link>}</p>
    <Section title="Brief" note={plan.reason || undefined} action={<CopyButton text={copy} />}>
      <div className="grid gap-5 lg:grid-cols-3">{fields.map((field) => { const written = lines(plan[field], plan.proof.length); return <div key={field}><h3 className="text-sm font-medium text-slate-200">{FIELDS[field]}</h3>
        {written.length ? <ul className="mt-2 space-y-2 text-sm text-slate-300">{written.map(({ text, proof }, i) => <li key={i}>{text} {proof.length ? proof.map((n) => <a key={n} href={`#source-${n}`} aria-label={`Source ${n}`} className={`mr-1 text-xs ${link}`}>[{n}]</a>)
          : <span className="whitespace-nowrap rounded bg-amber-400/10 px-1.5 py-0.5 text-xs text-amber-200">No source: your judgement</span>}</li>)}</ul> : <p className="mt-2 text-sm text-slate-500">Not written yet.</p>}</div>; })}</div>
      {canEdit && plan.budget && <p className="mt-4 text-sm text-slate-300"><span className="text-slate-400">Budget:</span> {plan.budget}</p>}
      {plan.proof.length > 0 && <><h3 className="mt-5 text-sm font-medium text-slate-200">Sources</h3><p className="text-xs text-slate-500">Counted {stamp.format(plan.createdAt)} IST. A link can show more now, if items were collected or rated since.</p>
        <ol className="mt-2 space-y-1.5 text-sm">{plan.proof.map(({ text, href, source }, i) => <li key={i} id={`source-${i + 1}`} className="scroll-mt-24 rounded target:bg-sky-500/10"><span className="text-slate-500">[{i + 1}] {source}: </span>
          {href.startsWith('/') ? <Link href={href} className={link}>{text}</Link> : <a href={href} target="_blank" rel="noreferrer" className={link}>{text}</a>}</li>)}</ol></>}
    </Section>

    {canEdit && <details id="brief" className="panel scroll-mt-24 p-4" open={!plan.startDate}><summary className="cursor-pointer text-sm font-semibold">Edit the brief, dates and targets</summary>
      <RelationForm action={savePlan} label="Save" className="mt-3 grid gap-3 sm:grid-cols-4 [&>button]:w-fit">
        <Fragment key={plan.updatedAt.toISOString()}>
        <HiddenFields fields={ids} />
        <label className="grid gap-1 text-xs text-slate-400 sm:col-span-3">Campaign name<input name="name" required maxLength={160} defaultValue={plan.name} className={fieldClass} /></label>
        <label className="grid gap-1 text-xs text-slate-400">Goal<select name="goal" defaultValue={plan.goal} className={fieldClass}>{Object.entries(GOALS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        {fields.map((field) => <label key={field} className="grid gap-1 text-xs text-slate-400 sm:col-span-4">{FIELDS[field]}<textarea name={field} rows={4} maxLength={3000} defaultValue={plan[field]} className={fieldClass} /></label>)}
        <label className="grid gap-1 text-xs text-slate-400">First day<input type="date" name="startDate" defaultValue={plan.startDate ?? ''} className={fieldClass} /></label>
        <label className="grid gap-1 text-xs text-slate-400">Last day<input type="date" name="endDate" defaultValue={plan.endDate ?? ''} className={fieldClass} /></label>
        <label className="grid gap-1 text-xs text-slate-400 sm:col-span-2">Budget and limits (only the owner and admins see it)<input name="budget" maxLength={300} defaultValue={plan.budget} className={fieldClass} /></label>
        <div className="sm:col-span-4"><TargetFields targets={plan.targets} /></div>
        <p className="text-xs text-slate-500 sm:col-span-4">One point per line. End a line with its source, such as [1]. Lines without one are marked as your judgement.</p>
        </Fragment>
      </RelationForm>
      <div className="mt-4 flex flex-wrap items-start gap-x-8 gap-y-4 border-t border-white/10 pt-4">
        {plan.proof.length > 0 && (ai.ready ? <div><RelationForm action={draftPlan} label="Add lines with AI" secondary className="space-y-2"><HiddenFields fields={ids} /></RelationForm>
          <p className="mt-1 max-w-md text-xs text-slate-500">Sends the sources above, the campaign name, the brand guide and earlier lessons to {AI_NAMES[provider] ?? provider}. Save your changes first.</p></div>
          : <p className="max-w-md text-xs text-slate-500">AI drafting is off: {ai.hasKey ? 'the AI spending limit is reached.' : 'no AI key is set.'} The brief works without it. <Link href="/settings" className={link}>Settings</Link></p>)}
        <details className="text-xs"><summary className="cursor-pointer text-slate-400">Delete this campaign</summary><RelationForm action={deletePlan} label="Delete for good" secondary className="mt-2 space-y-2"><p className="text-slate-400">Its brief and content are deleted. Logged pitches and placements stay under Pitches & placements.</p><HiddenFields fields={ids} /></RelationForm></details>
      </div>
    </details>}

    <ContentPlan outreach={pr ? { campaignId: pr.id, today, contacts: people, pitches: activity.pitches } : null} pieces={pieces.filter(({ concept }) => !concept)} ids={ids} canEdit={canEdit} aiReady={ai.ready} rules={{ avoid: guide.avoid, sources: sourcesOf(plan, guide), names: [name] }} />
    {pr && <PrWork activity={activity} href={prHref} />}

    {/* A new key each time: otherwise a save anywhere on the page is not shown until everything here is counted again, and sometimes not at all. */}
    <Suspense key={randomUUID()} fallback={<div role="status" className="panel px-6 py-10 text-center text-sm text-slate-300">Counting before and after…</div>}><Results plan={plan} project={project} today={today} canEdit={canEdit} activity={activity} prHref={prHref} head={live} mayRead={work?.actor.caps.has('analyst') ?? false} /></Suspense>
    {canEdit && plan.startDate ? <Section title="What we learned" note="Used when the AI helps with this brand’s next campaigns."><RelationForm action={saveLesson} label="Save lesson" secondary className="space-y-2"><HiddenFields fields={ids} />
      <textarea key={plan.learned} name="learned" aria-label="What we learned" rows={3} maxLength={1500} defaultValue={plan.learned} className={fieldClass} /></RelationForm></Section>
      : plan.learned && <Section title="What we learned"><p className="whitespace-pre-line text-sm text-slate-300">{plan.learned}</p></Section>}
  </div>;
}

type Head = typeof marketingCampaigns.$inferSelect;
async function Results({ plan, project, today, canEdit, activity, prHref, head, mayRead }: { head: Head | null; mayRead: boolean; activity: Activity; prHref: string; plan: Plan; project: Project; today: string; canEdit: boolean }) {
  if (!plan.startDate || !plan.endDate) return head ? <NotYet start={null} href="#brief" /> : <Section title="Before and after"><p className="text-sm text-slate-400">Add the first and last day of the campaign to measure it.</p></Section>;
  const span = resultDays(plan.startDate, plan.endDate, today);
  if (!span) return head ? <NotYet start={plan.startDate} href="#brief" /> : <Section title="Before and after"><p className="text-sm text-slate-400">Results start the day after {dayName(plan.startDate)}, the first day of the campaign.</p></Section>;
  const linkOf = (days: { start: string; end: string }, more: Record<string, string>) => searchLink('/search/queries', project.id, fixedScope({ brand: project.id, market: undefined }, days.start, days.end), more);
  const name = head?.product.name;
  const [collected, search, named, ads, judged] = await Promise.all([coverageResults(project, plan.market, plan.focus, span, canEdit), searchResults(project.id, plan.focus, span, linkOf, name),
    name ? mentionResults(project, plan.market, name, span, canEdit) : null, canEdit ? adResults(project.id, span) : null, head ? effectFor({ plan, head, project }) : null]);
  // Beside all news about the brand, the part the team can show it earned.
  const coverage = [...named ? [named] : [], ...collected.flatMap((row) => row.key === 'news' ? [row, placementResults(activity, span, prHref)] : [row])];
  const range = ({ start, end }: { start: string; end: string }) => start === end ? dayName(start) : `${dayName(start)} to ${dayName(end)}`;
  return <>{head && <DidItWork name={head.product.name} effect={judged?.effect ?? null} read={judged?.read ?? null} span={span} ids={{ projectId: project.id, id: plan.id }} mayRead={mayRead} />}
  <Section title="Before and after" className={head ? 'mt-5' : ''} note={`${span.length} ${span.length === 1 ? 'day' : 'days'} each. Before: ${range(span.before)}. During: ${range(span.during)}${span.running ? ', so far' : ''}. After: ${span.after ? range(span.after) : span.running ? 'once the campaign has ended' : `ready on ${dayName(span.afterFrom)}`}.`}>
    <Table title="News, social and community" rows={coverage} span={span} targets={plan.targets} />
    {search ? <Table title="Google searches" rows={search} span={span} targets={plan.targets} /> : <p className="mt-5 text-sm text-slate-400">Google searches are not connected for {brandName(project.name)}. <Link href={`/search/setup?rs=1&brand=${project.id}`} className={link}>Connect</Link></p>}
    {ads && <Table title="Ads" rows={[ads]} span={span} targets={{}} />}
    {canEdit ? <Suspense fallback={<p role="status" className="mt-5 text-sm text-slate-400">Reading orders. A long period can take a few minutes.</p>}><Orders project={project} span={span} today={today} plan={plan} rows={[...coverage, ...search ?? []]} /></Suspense>
      : <Next plan={plan} span={span} rows={[...coverage, ...search ?? []]} />}
    <p className="mt-5 text-xs text-slate-500">This shows what changed, not what caused it. Offers, seasons, matches, ads and news can move the same figures. When both figures are under 5 the change is called too few, because small numbers jump by chance.</p>
  </Section></>;
}

async function Orders({ project, span, today, plan, rows }: { project: Project; span: Span; today: string; plan: Plan; rows: ResultRow[] }) {
  const orders = await orderResults(project.id, span, today);
  const read = orders && 'rows' in orders ? orders.rows : [];
  return <>{!orders ? <p className="mt-5 text-sm text-slate-400">Orders are not connected for {brandName(project.name)}. <Link href={`/attribution/setup?rs=1&brand=${project.id}`} className={link}>Connect</Link></p>
    : 'issue' in orders ? <p role="status" className="mt-5 text-sm text-amber-200">Orders could not be read. {orders.issue}</p> : <Table title="Orders" rows={orders.rows} span={span} targets={plan.targets} />}
    <Next plan={plan} span={span} rows={[...rows, ...read]} /></>;
}

/** Targets met, targets nobody can check yet, and one test for the next campaign. */
function Next({ plan, span, rows }: { plan: Plan; span: Span; rows: ResultRow[] }) {
  const wanted = Object.keys(plan.targets) as (keyof typeof MEASURES)[];
  if (!wanted.length) return <p className="mt-5 text-sm text-slate-400">No targets set. Add them in the brief to see whether the campaign reached them.</p>;
  const results = wanted.map((key) => { const row = rows.find((entry) => entry.key === key); return { key, met: row ? against(row, plan.targets)?.met ?? null : null }; });
  const unknown = results.filter(({ met }) => met === null);
  const next = span.running ? null : nextTest(rows, plan.targets);
  return <div className="mt-5 rounded-lg border border-white/10 p-3 text-sm text-slate-300"><p className="font-medium text-slate-100">{results.filter(({ met }) => met).length} of {wanted.length} targets reached{span.running ? ' so far' : ''}</p>
    {unknown.length > 0 && <p className="mt-1 text-amber-200">Gap in the data: no figure yet for {unknown.map(({ key }) => MEASURES[key].toLowerCase()).join(', ')}.</p>}
    {next && <p className="mt-2"><span className="text-slate-400">One test for the next campaign, for {next.measure.toLowerCase()}:</span> {next.test} <span className="text-xs text-slate-500">Chosen by a fixed rule from the target missed by most.</span></p>}</div>;
}

function Table({ title, rows, span, targets }: { title: string; rows: ResultRow[]; span: Span; targets: Record<string, number> }) {
  const aimed = rows.some((row) => against(row, targets));
  const goal = (row: ResultRow) => { const result = against(row, targets); return result ? <>{fmt(result.target)} <span className={result.met ? 'text-emerald-300' : 'text-slate-400'}>{result.met === null ? '' : result.met ? 'reached' : span.running ? 'not yet' : 'missed'}</span></> : '—'; };
  const value = (cell: Cell | null) => cell?.value == null ? <span className="text-slate-500">—</span> : cell.href && cell.value !== 0 ? <Link href={cell.href} className="tabular-nums text-slate-100 underline decoration-sky-400/40 underline-offset-4 hover:text-sky-300">{fmt(cell.value)}</Link> : <span className="tabular-nums">{fmt(cell.value)}</span>;
  const notes = [...Map.groupBy(rows.filter(({ note }) => note), ({ note }) => note!)].map(([note, group]) => `${group.length > 2 ? ['All rows', rows.filter((row) => !group.includes(row)).map(({ label }) => label).join(', ')].filter(Boolean).join(' except ') : group.map(({ label }) => label).join(', ')}: ${note}`);
  return <div className="mt-5 overflow-x-auto first:mt-0"><table className="w-full min-w-[480px] text-sm"><caption className="mb-1 text-left text-sm font-medium text-slate-200">{title}</caption>
    <thead className="border-b border-white/10 text-xs text-slate-400"><tr><th scope="col" className="w-2/5 py-2 text-left font-medium">Measure</th>{['Before', 'During', ...aimed ? ['Target'] : [], 'Change', ...span.after ? ['After', 'Change'] : []].map((label, i) => <th key={i} scope="col" className="px-2 text-right font-medium">{label}</th>)}</tr></thead>
    <tbody className="divide-y divide-white/5">{rows.map((row) => <tr key={row.label}><th scope="row" className="py-1.5 text-left font-normal text-slate-300">{row.label}</th>
      <td className="px-2 text-right">{value(row.before)}</td><td className="px-2 text-right">{value(row.during)}</td>{aimed && <td className="whitespace-nowrap px-2 text-right tabular-nums text-slate-300">{goal(row)}</td>}<td className="whitespace-nowrap px-2 text-right tabular-nums text-slate-300">{row.change ?? '—'}</td>
      {span.after && <><td className="px-2 text-right">{value(row.after)}</td><td className="whitespace-nowrap px-2 text-right tabular-nums text-slate-300">{row.afterChange ?? '—'}</td></>}</tr>)}</tbody></table>
    {notes.map((note) => <p key={note} className="mt-1.5 text-xs text-amber-200/80">{note}</p>)}</div>;
}
