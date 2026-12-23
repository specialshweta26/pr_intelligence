import Link from 'next/link';
import { desc, eq, inArray } from 'drizzle-orm';
import { notFound } from 'next/navigation';
import { Fragment } from 'react';
import { HiddenFields, RelationForm } from '@/app/media/relation-form';
import { fieldClass } from '@/app/media/relation-styles';
import { dayName, stamp } from '@/app/youtube/parts';
import { fmt, link, Section } from '@/components/insight-kit';
import { EmptyState, PageHeader } from '@/components/ui';
import { brandName } from '@/lib/brand-name';
import { CHANNELS, isChannel, sourcesOf } from '@/lib/campaign-content';
import { aiStatus } from '@/lib/claude';
import { getDb } from '@/lib/db';
import { campaignPlans, marketingAudit, users } from '@/lib/db/schema';
import { intelligenceScope } from '@/lib/intelligence-scope';
import { workspaceOf, type Actor } from '@/lib/marketing/access';
import { LEFT_OUT, type LeftOut } from '@/lib/marketing/audience';
import { authorsOf, checkCampaign, decisionsOf, jobsOf, offerFacts, openCampaign, PROBLEMS, resultsOf, versionsOf, type Campaign, type Checked } from '@/lib/marketing/campaigns';
import { IDEA_FIELDS } from '@/lib/marketing/ideas';
import { hideSmall, rupees } from '@/lib/marketing/metrics';
import { codeOf, holds, rankProducts, type Issue, type Product } from '@/lib/marketing/products';
import { productsFor, segmentsOf, SourceError, type Segment, type Segments } from '@/lib/marketing/sources';
import { REVIEWS, STATUSES, type ReviewKind } from '@/lib/marketing/workflow';
import { writeAll } from '../../actions';
import { PieceCard } from '../../content';
import { countSegment, decideCampaign, enterSpent, finishCampaign, moveCampaign, optOut, saveIdea, saveOffer, scheduleCampaign, sendNext, settleBatch, submitCampaign, writeIdeas } from '../../marketing-actions';
import { SampleNote } from '../../parts';

export const metadata = { title: 'Campaign workspace' };
export const dynamic = 'force-dynamic';

const STEPS = { offer: 'Offer and people', words: 'Ideas and words', signoff: 'Sign-off', sending: 'Sending', results: 'Results', history: 'History' } as const;
type Step = keyof typeof STEPS;
type Ids = { projectId: number; id: number };
const label = 'grid gap-1 text-xs text-slate-400';

export default async function WorkspacePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ step?: string | string[] }> }) {
  const [{ id: raw }, { step: asked }] = await Promise.all([params, searchParams]);
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id < 1 || id > 2_147_483_647) notFound();
  const [plan] = await (await getDb()).select({ projectId: campaignPlans.projectId }).from(campaignPlans).where(eq(campaignPlans.id, id));
  const work = plan ? await workspaceOf(plan.projectId) : null;
  if (!work) notFound();
  const { actor, project, settings } = work;
  const name = brandName(project.name);
  if (!settings.enabled || !actor.caps.size) return <EmptyState message={settings.enabled ? 'You have no role in this brand’s marketing workspace. An admin can give you one.' : `The marketing workspace is switched off for ${name}.`} />;
  const campaign = (await openCampaign(actor, id))!;
  const step = (typeof asked === 'string' && Object.hasOwn(STEPS, asked) && campaign.head ? asked : 'offer') as Step;
  const checked = campaign.head ? await checkCampaign(campaign) : null;
  const sample = (campaign.head?.dataMode ?? settings.dataMode) === 'sample';
  const ids = { projectId: project.id, id };
  const at = (to: Step) => `/planner/${id}/workspace?rs=1&brand=${project.id}&step=${to}`;
  const all = { campaign, checked: checked!, actor, ids };
  return <div className="space-y-5">
    <PageHeader title={campaign.plan.name} subtitle={`${name} · ${STATUSES[campaign.status]}${campaign.head ? ` · version ${campaign.head.version}` : ''}${campaign.head && campaign.head.status !== campaign.status ? ' · changed since it was submitted, so it has to be signed off again' : ''}`} />
    <Link href={`/planner/${id}?rs=1&brand=${project.id}`} className={`text-sm ${link}`}>Brief and other content</Link>
    {sample && <SampleNote />}
    <nav aria-label="Campaign steps" className="flex gap-1 overflow-x-auto border-b border-white/10">{(Object.entries(STEPS) as [Step, string][]).map(([key, text]) => campaign.head || key === 'offer' ? <Link key={key} href={at(key)} aria-current={step === key ? 'page' : undefined} className={`-mb-px shrink-0 border-b-2 px-3 py-2 text-sm ${step === key ? 'border-sky-400 text-slate-100' : 'border-transparent text-slate-400 hover:text-slate-200'}`}>{text}</Link> : <span key={key} className="shrink-0 px-3 py-2 text-sm text-slate-600">{text}</span>)}</nav>
    {step === 'offer' && <Offer campaign={campaign} checked={checked} actor={actor} ids={ids} sample={sample} />}
    {step === 'words' && <Words {...all} />}
    {step === 'signoff' && <SignOff {...all} />}
    {step === 'sending' && <Sending {...all} />}
    {step === 'results' && <Results {...all} />}
    {step === 'history' && <History id={id} />}
  </div>;
}

type Props = { campaign: Campaign; checked: Checked; actor: Actor; ids: Ids };
const locked = ({ status }: Campaign) => ['running', 'paused', 'failed', 'completed', 'cancelled'].includes(status);
const Issues = ({ list }: { list: Issue[] }) => list.length ? <ul className="mt-3 space-y-1 text-sm">{list.map(({ blocks, text }, i) => <li key={i} className={blocks ? 'text-rose-300' : 'text-amber-200'}>{blocks ? 'Fix: ' : 'Check: '}{text}</li>)}</ul> : <p className="mt-3 text-sm text-emerald-300">Nothing to fix.</p>;
const Facts = ({ list }: { list: [string, string][] }) => <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">{list.map(([key, value]) => <div key={key}><dt className="text-xs text-slate-500">{key}</dt><dd className="tabular-nums text-slate-100">{value}</dd></div>)}</dl>;

const named = (product: Product) => `${product.name} (${rupees(product.price)}, ${codeOf(product)})`;
async function Offer({ campaign, checked, actor, ids, sample }: Omit<Props, 'checked'> & { checked: Checked | null; sample: boolean }) {
  const { head, plan, settings } = campaign;
  const now = new Date();
  const { products } = await productsFor(ids.projectId, sample ? 'sample' : 'live', now);
  const { ready, out } = rankProducts(products, settings.rules, now);
  const brief = head?.brief;
  const { rules } = settings;
  const canEdit = actor.caps.has('creator') && !locked(campaign);
  const people = brief?.audience ?? { ...rules, segmentId: null, segmentName: null };
  const segments = sample || !canEdit ? null : await segmentsOf(ids.projectId).catch((error: unknown) => error instanceof SourceError ? error.message : 'The CDP could not be reached.');
  return <>
    {canEdit && (products.length ? <Section title="Product, offer and people" note={head ? 'Saving makes a new version. A campaign in review or approved goes back to draft.' : 'Choose what to promote to open the other steps.'}>
      <RelationForm action={saveOffer} label="Save" className="grid gap-3 sm:grid-cols-4 [&>button]:w-fit"><Fragment key={head?.version ?? 0}><HiddenFields fields={{ ...ids, version: head?.version ?? 0 }} />
        <label className={`${label} sm:col-span-4`}>Product<select name="article" required defaultValue={brief ? products.find((product) => holds(product, brief.article))?.article ?? '' : ''} className={fieldClass}><option value="" disabled>Choose a product</option><optgroup label="Worth promoting">{ready.map(({ product }) => <option key={product.article} value={product.article}>{named(product)}</option>)}</optgroup><optgroup label="Left out by a rule">{out.slice(0, 500).map(({ product }) => <option key={product.article} value={product.article}>{named(product)}</option>)}</optgroup></select></label>
        <label className={label}>Discount, %<input name="discountPct" inputMode="numeric" defaultValue={brief?.discountPct ?? 0} className={fieldClass} /></label>
        <label className={label}>Units you aim to sell<input name="units" inputMode="numeric" defaultValue={brief?.units ?? ''} className={fieldClass} /></label>
        <label className={label}>First day<input name="startDate" type="date" required defaultValue={plan.startDate ?? ''} className={fieldClass} /></label>
        <label className={label}>Last day<input name="endDate" type="date" required defaultValue={plan.endDate ?? ''} className={fieldClass} /></label>
        <label className={label}>Budget, ₹<input name="budget" inputMode="decimal" defaultValue={brief ? brief.budget / 100 : ''} className={fieldClass} /></label>
        <label className={label}>Held back to measure, %<input name="holdoutPct" inputMode="numeric" required defaultValue={people.holdoutPct} className={fieldClass} /></label>
        <label className={label}>Leave out buyers of the last, days<input name="skipBoughtDays" inputMode="numeric" required defaultValue={people.skipBoughtDays} className={fieldClass} /></label>
        <label className={label}>Leave out people messaged in the last, days<input name="skipMessagedDays" inputMode="numeric" required defaultValue={people.skipMessagedDays} className={fieldClass} /></label>
        {!sample && <SegmentFields list={segments} chosen={people} />}
      </Fragment></RelationForm></Section> : <Section title="No products yet"><p className="text-sm text-slate-300">Connect Sales & Stock in the <Link href={`/planner/setup?rs=1&brand=${ids.projectId}`} className={link}>workspace setup</Link>, or use made-up data there.</p></Section>)}
    {checked && head && <>
      <Section title="Can we afford this offer?" note={`${head.product.name}. Tax, cost of goods, delivery and payment are each taken off once.`}>
        {checked.offer && <Facts list={[['Customer pays', rupees(checked.offer.unit.pays)], ['Left per unit', rupees(checked.offer.unit.contribution)], ['Margin', checked.offer.unit.marginPct === null ? 'Unknown' : `${checked.offer.unit.marginPct.toFixed(1)}%`], ['Largest discount', checked.offer.maxDiscount === null ? '—' : `${checked.offer.maxDiscount}%`], ['Can be sold', fmt(checked.offer.available)], ['Extra stock', fmt(checked.offer.excess)], ['Budget', rupees(head.brief.budget)], ['Extra sales to earn it back', fmt(checked.offer.needed)]]} />}
        <Issues list={checked.issues.stock} /></Section>
      <Section title="Who gets it?" note={checked.audience ? 'Counts of made-up people. Someone can be left out for more than one reason but is counted once in the total.' : 'This app sees counts only, never names or contacts.'}>
        {checked.audience ? <><Facts list={[['All', fmt(checked.audience.total)], ['Left out', fmt(checked.audience.leftOut)], ['Idea A', fmt(checked.audience.a)], ['Idea B', fmt(checked.audience.b)], ['Held back, get nothing', fmt(checked.audience.holdout)]]} />
          <ul className="mt-3 space-y-1 text-sm text-slate-300">{(Object.entries(checked.audience.reasons) as [LeftOut, number][]).filter(([, count]) => count).map(([key, count]) => <li key={key}>{LEFT_OUT[key]}: {hideSmall(count)}</li>)}</ul></>
          : <RelationForm action={countSegment} label="Count the segment in the CDP" secondary className="space-y-2"><HiddenFields fields={ids} /><p className="text-sm text-slate-300">{head.brief.audience.segmentName || head.brief.audience.segmentId || 'No segment saved yet.'}</p></RelationForm>}
        <Issues list={checked.issues.customer} /></Section></>}
  </>;
}

async function Words({ campaign, checked, actor, ids }: Props) {
  const { concepts, pieces, plan, guide, head } = campaign;
  const ai = await aiStatus();
  const canEdit = actor.caps.has('creator') && !locked(campaign);
  const names = [brandName(campaign.project.name), head!.product.name];
  const rules = { avoid: guide.avoid, sources: [...sourcesOf(plan, guide), ...offerFacts(campaign)], names };
  const empty = pieces.filter(({ parts }) => !Object.values(parts).some(Boolean)).length;
  return <>
    <Section title="Two ideas" note="Each goes to half of the people, so the results show which one sells more. They must differ in what they say, not only in wording.">
      {canEdit && ai.ready && <RelationForm action={writeIdeas} label={concepts.some(({ idea }) => idea) ? 'Think of two new ideas with AI' : 'Think of two ideas with AI'} secondary className="space-y-1"><HiddenFields fields={ids} /><p className="text-xs text-slate-500">Sends the brief, the offer and the brand guide to the AI provider chosen in Settings. Costs, margin, budget and people are not sent.{concepts.some(({ idea }) => idea) ? ' It replaces both ideas below.' : ''}</p></RelationForm>}
      {canEdit && !ai.ready && <p className="text-sm text-slate-400">AI writing is off. You can write both ideas yourself.</p>}
      <Issues list={checked.issues.brand} />
      {canEdit && ai.ready && empty > 0 && <RelationForm action={writeAll} label={`Write ${Math.min(empty, 6)} empty pieces with AI`} secondary className="mt-3 space-y-1"><HiddenFields fields={ids} /></RelationForm>}
    </Section>
    {concepts.map((concept) => <Section key={concept.letter} title={`Idea ${concept.letter}${concept.name ? `: ${concept.name}` : ''}`} note={concept.byAi ? 'Started with AI' : undefined}>
      {!canEdit && <dl className="space-y-2 text-sm">{Object.entries(IDEA_FIELDS).map(([key, [text]]) => <div key={key}><dt className="text-xs text-slate-500">{text}</dt><dd className="whitespace-pre-line text-slate-200">{concept[key as keyof typeof IDEA_FIELDS] || '—'}</dd></div>)}</dl>}
      {canEdit && <RelationForm action={saveIdea} label="Save idea" secondary className="grid gap-3 sm:grid-cols-2 [&>button]:w-fit"><Fragment key={concept.updatedAt.toISOString()}><HiddenFields fields={{ ...ids, letter: concept.letter }} />
        {Object.entries(IDEA_FIELDS).map(([key, [text, max]]) => <label key={key} className={label}>{text}{key === 'name' ? <input name={key} maxLength={max} defaultValue={concept.name} className={fieldClass} /> : <textarea name={key} rows={key === 'idea' ? 3 : 5} maxLength={max} required={key === 'idea'} defaultValue={concept[key as keyof typeof IDEA_FIELDS]} className={fieldClass} />}</label>)}
        <label className={`${label} sm:col-span-2`}>Pictures and videos to use, one per line. Add | and the last day you may use it, such as: shoe-photo.jpg | 2027-01-31<textarea name="assets" rows={2} defaultValue={concept.assets.map(({ ref, until }) => until ? `${ref} | ${until}` : ref).join('\n')} className={fieldClass} /></label></Fragment></RelationForm>}
      <ul className="mt-4 space-y-3">{pieces.filter((piece) => piece.concept === concept.letter).flatMap((piece) => isChannel(piece.channel) ? [<PieceCard key={piece.id} whole outreach={null} piece={{ ...piece, channel: piece.channel }} ids={ids} rules={rules} canEdit={canEdit} aiReady={ai.ready} />] : [])}</ul>
    </Section>)}
  </>;
}

async function SignOff({ campaign, checked, actor, ids }: Props) {
  const { status, fingerprint, approvals, head } = campaign;
  const given = decisionsOf(campaign);
  const who = [...new Set(approvals.map(({ userId }) => userId).filter((id): id is number => id !== null))];
  const names = new Map(who.length ? (await (await getDb()).select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, who))).map((person) => [person.id, person.name]) : []);
  const mine = authorsOf(campaign).has(actor.userId);
  const wrong = Object.values(checked.issues).flat().filter(({ blocks }) => blocks).length;
  return <>
    <Section title="Sign-off" note="Four people’s jobs, and nobody signs off a campaign they worked on. Any important change takes every sign-off back.">
      {status === 'draft' && actor.caps.has('creator') && <RelationForm action={submitCampaign} label="Submit for sign-off" className="space-y-2"><HiddenFields fields={ids} /><p className="text-sm text-slate-300">{wrong ? `${wrong} ${wrong === 1 ? 'point has' : 'points have'} to be fixed first. They are listed below.` : 'Everything passes the checks.'}</p></RelationForm>}
      {status === 'rejected' && <p className="text-sm text-amber-200">Sent back. Change what was asked for, then submit it again.</p>}
      {status === 'approved' && <p className="text-sm text-emerald-300">Approved.{head!.dataMode === 'live' ? ' This app sends nothing to real people: set it up in the CDP with the words from “Ideas and words”.' : ' It can be scheduled under “Sending”.'}</p>}
      {status === 'in_review' && mine && <p className="text-sm text-slate-300">You worked on this campaign, so someone else has to sign it off.</p>}
      <ul className="mt-4 grid gap-3 lg:grid-cols-2">{(Object.entries(REVIEWS) as [ReviewKind, (typeof REVIEWS)[ReviewKind]][]).map(([kind, review]) => { const decision = given.get(kind); return <li key={kind} className="rounded-lg border border-white/10 p-3"><h3 className="font-medium text-slate-100">{review.label}</h3><p className="text-xs text-slate-400">{review.asks}</p>
        <p className={`mt-1 text-sm ${decision?.approved ? 'text-emerald-300' : decision ? 'text-rose-300' : 'text-slate-400'}`}>{decision ? `${decision.approved ? 'Signed off' : 'Sent back'} by ${names.get(decision.userId ?? 0) ?? 'someone who left'}, ${stamp.format(decision.createdAt)}${decision.reason ? `: ${decision.reason}` : ''}` : 'Waiting'}</p>
        <Issues list={checked.issues[kind]} />
        {status === 'in_review' && !decision && !mine && actor.caps.has(review.by) && <div className="mt-3 space-y-3"><RelationForm action={decideCampaign} label="Sign off" className="space-y-2"><HiddenFields fields={{ ...ids, kind, approved: 1, fingerprint: fingerprint! }} /></RelationForm>
          <RelationForm action={decideCampaign} label="Send back" secondary className="space-y-2"><HiddenFields fields={{ ...ids, kind, approved: 0, fingerprint: fingerprint! }} /><label className={label}>What has to change<textarea name="reason" rows={2} required maxLength={600} className={fieldClass} /></label></RelationForm></div>}</li>; })}</ul>
    </Section>
  </>;
}

const JOB = { planned: 'Waiting', sending: 'Going out', sent: 'Done', unknown: 'No answer', failed: 'Refused', cancelled: 'Cancelled' } as const;
async function Sending({ campaign, checked, actor, ids }: Props) {
  const { status, head, settings } = campaign;
  if (head!.dataMode === 'live') return <Section title="Sending"><p className="text-sm text-slate-300">This app does not send to real people. Once the campaign is approved, set it up in the CDP: choose the segment, hold back {head!.brief.audience.holdoutPct}% and paste the words. It can be connected after the CDP team opens a campaign permission and you agree to a small pilot.</p></Section>;
  const jobs = await jobsOf(ids.id);
  const can = actor.caps.has('crm');
  const waiting = jobs.filter(({ state, version }) => state === 'planned' && version === head!.version).length;
  const done = jobs.some(({ version }) => version === head!.version) && jobs.filter(({ version }) => version === head!.version).every(({ state }) => state === 'sent');
  return <>
    <Section title="Sending, simulated" note="Practice only: made-up people, a made-up provider, and no way from here to a real inbox or phone.">
      {(settings.paused || settings.allPaused) && <p className="mb-3 text-sm text-amber-200">Sending is paused for {settings.allPaused ? 'every brand' : 'this brand'} in the setup.</p>}
      {!can && <p className="text-sm text-slate-400">Only someone with the customer role can run this.</p>}
      {can && <div className="flex flex-wrap items-start gap-6">
        {status === 'approved' && <RelationForm action={scheduleCampaign} label="Schedule" className="space-y-2"><HiddenFields fields={ids} /><p className="text-sm text-slate-300">Writes down each batch first: {fmt(checked.audience!.a + checked.audience!.b)} people, {fmt(checked.audience!.holdout)} held back.</p></RelationForm>}
        {(status === 'scheduled' || status === 'running') && waiting > 0 && <RelationForm action={sendNext} label="Send the next day" className="space-y-2"><HiddenFields fields={ids} /><label className={label}>Practise a problem<select name="problem" className={fieldClass}>{Object.entries(PROBLEMS).map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select></label></RelationForm>}
        {(status === 'scheduled' || status === 'running') && <RelationForm action={optOut} label="25 people opt out" secondary className="space-y-1"><HiddenFields fields={ids} /></RelationForm>}
        {['scheduled', 'running'].includes(status) && <RelationForm action={moveCampaign} label="Pause" secondary className="space-y-1"><HiddenFields fields={{ ...ids, to: 'paused' }} /></RelationForm>}
        {['paused', 'failed'].includes(status) && <RelationForm action={moveCampaign} label="Go on" className="space-y-1"><HiddenFields fields={{ ...ids, to: 'running' }} /></RelationForm>}
        {status === 'running' && done && <RelationForm action={finishCampaign} label="Finish and make up the orders" className="space-y-1"><HiddenFields fields={ids} /></RelationForm>}
        {!['completed', 'cancelled'].includes(status) && <details className="text-xs"><summary className="cursor-pointer text-slate-400">Cancel the campaign</summary><RelationForm action={moveCampaign} label="Cancel for good" secondary className="mt-2 space-y-1"><HiddenFields fields={{ ...ids, to: 'cancelled' }} /></RelationForm></details>}
      </div>}
      {!jobs.length && status !== 'approved' && <p className="mt-3 text-sm text-slate-400">All four sign-offs are needed before anything can be scheduled.</p>}
    </Section>
    {jobs.length > 0 && <Section title="Batches"><div className="overflow-x-auto"><table className="w-full min-w-[640px] text-sm"><thead className="border-b border-white/10 text-left text-xs text-slate-400"><tr>{['Day', 'Channel', 'Idea', 'People', 'Reached', 'Opted out', 'Failed', 'State'].map((text) => <th key={text} scope="col" className="py-2 pr-3 font-medium">{text}</th>)}</tr></thead>
      <tbody className="divide-y divide-white/5">{jobs.map((job) => <tr key={job.id} className={job.version === head!.version ? '' : 'text-slate-500'}><td className="py-1.5 pr-3">{dayName(job.day)}</td><td className="pr-3">{isChannel(job.channel) ? CHANNELS[job.channel].label : job.channel}</td><td className="pr-3">{job.variant}{job.batch + 1}</td>{[job.recipients, job.sent, job.skipped, job.failed].map((n, i) => <td key={i} className="pr-3 tabular-nums">{fmt(n)}</td>)}
        <td className="py-1.5">{JOB[job.state]}{job.note && <span className="block text-xs text-amber-200">{job.note}</span>}
          {can && job.state === 'unknown' && <span className="mt-1 flex gap-3"><RelationForm action={settleBatch} label="It went out" secondary className="space-y-1"><HiddenFields fields={{ ...ids, jobId: job.id, out: 1 }} /></RelationForm><RelationForm action={settleBatch} label="It did not" secondary className="space-y-1"><HiddenFields fields={{ ...ids, jobId: job.id, out: 0 }} /></RelationForm></span>}
          {can && job.state === 'failed' && <RelationForm action={settleBatch} label="Try it again" secondary className="mt-1 space-y-1"><HiddenFields fields={{ ...ids, jobId: job.id, out: 0 }} /></RelationForm>}</td></tr>)}</tbody></table></div></Section>}
  </>;
}

async function Results({ campaign, actor, ids }: Props) {
  const head = campaign.head!;
  if (head.dataMode === 'live') return <Section title="Results"><p className="text-sm text-slate-300">What a real campaign added cannot be worked out yet: the CDP has to give the buyers and orders of the people messaged and of those held back, by campaign. Until then, <Link href={`/planner/${ids.id}?rs=1&brand=${ids.projectId}`} className={link}>the campaign’s page</Link> compares its sales with similar products that had no campaign.</p></Section>;
  const results = await resultsOf(campaign, intelligenceScope({ period: 'today' }).end);
  if (!results?.result) return <Section title="Results"><p className="text-sm text-slate-400">Results appear when the campaign has finished.</p></Section>;
  const { treatment, holdout, ideas, result, cost } = results;
  const pct = (part: number, all: number) => all ? `${(part / all * 100).toFixed(2)}%` : '—';
  const rows = [['Messaged', treatment], ['Idea A', ideas.A], ['Idea B', ideas.B], ['Held back', holdout]] as const;
  return <>
    <Section title={`${rupees(result.net)} extra profit${results.provisional ? ', not final' : ''}`} note={results.provisional ? `Customers can still return goods until ${results.settled ? dayName(results.settled) : 'the end of the return days'}.` : 'The return days are over.'}>
      <Facts list={[['Messaged people who bought', pct(treatment.buyers, treatment.assigned)], ['Held-back people who bought', pct(holdout.buyers, holdout.assigned)], ['Difference', `${result.points.toFixed(2)} points`], ['Extra purchases', fmt(result.extraBuyers)], ['They earned', rupees(result.contribution)], [results.costIsPlan ? 'Cost, as planned' : 'Cost', rupees(cost)], ['Left', rupees(result.net)]]} />
      <p className="mt-4 text-sm text-slate-300">People held back would have bought {pct(holdout.buyers, holdout.assigned)} of the time anyway. Only what is above that counts. The gap could still be partly chance: this app does not call it proven.</p>
      {actor.caps.has('budget') && <RelationForm action={enterSpent} label="Save the real cost" secondary className="mt-4 max-w-xs space-y-2"><HiddenFields fields={ids} /><label className={label}>What it really cost, ₹<input key={head.spent} name="spent" inputMode="decimal" defaultValue={head.spent === null ? '' : head.spent / 100} className={fieldClass} /></label></RelationForm>}
    </Section>
    <Section title="By group" note="Everyone assigned counts, also those the message did not reach."><div className="overflow-x-auto"><table className="w-full min-w-[480px] text-sm"><thead className="border-b border-white/10 text-left text-xs text-slate-400"><tr>{['Group', 'People', 'Buyers', 'Bought', 'Profit before campaign cost'].map((text) => <th key={text} scope="col" className="py-2 pr-3 font-medium">{text}</th>)}</tr></thead>
      <tbody className="divide-y divide-white/5">{rows.map(([text, arm]) => <tr key={text}><th scope="row" className="py-1.5 pr-3 text-left font-normal">{text}</th><td className="pr-3 tabular-nums">{fmt(arm.assigned)}</td><td className="pr-3 tabular-nums">{fmt(arm.buyers)}</td><td className="pr-3 tabular-nums">{pct(arm.buyers, arm.assigned)}</td><td className="tabular-nums">{rupees(arm.contribution)}</td></tr>)}</tbody></table></div>
      <p className="mt-3 text-xs text-slate-500">{fmt(results.received)} records came in for {fmt(results.orders)} orders, because the shop and the sales system each report a sale. Each order counts once. Refunds taken off: {fmt(results.refunds)}.{results.unmatched ? ` ${results.unmatched} refunds have no order and are left out.` : ''} Calculation: {results.calc}.</p></Section>
  </>;
}

async function History({ id }: { id: number }) {
  const versions = await versionsOf(id);
  const log = await (await getDb()).select({ entry: marketingAudit, name: users.name }).from(marketingAudit).leftJoin(users, eq(users.id, marketingAudit.userId)).where(eq(marketingAudit.planId, id)).orderBy(desc(marketingAudit.id)).limit(100);
  return <>
    <Section title="Facts behind the latest version" note={versions[0] ? `Version ${versions[0].version}, ${stamp.format(versions[0].createdAt)} IST. Calculation ${versions[0].calcVersion}.` : undefined}><ol className="space-y-1.5 text-sm">{versions[0]?.evidence.map((entry) => <li key={entry.id}><span className="text-slate-500">[{entry.id}]</span> {entry.text} <span className="text-xs text-slate-500">{entry.source}, {entry.window.toLowerCase()}, as of {stamp.format(new Date(entry.asOf))}</span></li>)}</ol></Section>
    <Section title="Versions" note="A saved version never changes."><ul className="space-y-1 text-sm text-slate-300">{versions.map((version) => <li key={version.id}>Version {version.version}, {stamp.format(version.createdAt)}{version.via === 'mcp' ? ', from a chat assistant' : ''}</li>)}</ul></Section>
    <Section title="Who did what"><ul className="space-y-1 text-sm text-slate-300">{log.map(({ entry, name }) => <li key={entry.id}><span className="text-slate-500">{stamp.format(entry.at)}</span> {name ?? 'Someone who left'}{entry.via === 'mcp' ? ' (chat assistant)' : ''}: {entry.action}{entry.detail ? `. ${entry.detail}` : ''}</li>)}</ul></Section>
  </>;
}

const sizeOf = ({ people, countedAt }: Segment) => people === null ? 'size not counted yet' : `about ${hideSmall(people)} people${countedAt ? `, counted ${dayName(new Date(Date.parse(countedAt) + 5.5 * 3_600_000).toISOString().slice(0, 10))}` : ''}`;
/** Choose one of the brand's own CDP segments. Without any, the id can be entered by hand. */
function SegmentFields({ list, chosen }: { list: Segments | string | null; chosen: { segmentId: string | null; segmentName: string | null } }) {
  const { own, shared } = list && typeof list === 'object' ? list : { own: [], shared: [] };
  const known = own.some(({ id }) => id === chosen.segmentId);
  const byHand = <><label className={`${label} sm:col-span-2`}>Name of the CDP segment<input name="segmentName" maxLength={120} defaultValue={chosen.segmentName ?? ''} className={fieldClass} /></label><label className={`${label} sm:col-span-2`}>Its id in the CDP<input name="segmentId" maxLength={100} defaultValue={chosen.segmentId ?? ''} className={fieldClass} /></label></>;
  return <div className="space-y-3 sm:col-span-4">
    {own.length > 0 && <label className={label}>CDP segment<select name="segment" defaultValue={known ? chosen.segmentId! : ''} className={fieldClass}><option value="">{chosen.segmentId && !known ? chosen.segmentName || chosen.segmentId : 'Not chosen yet'}</option>{own.map((segment) => <option key={segment.id} value={segment.id}>{segment.name} ({sizeOf(segment)}{segment.published ? '' : ', draft'})</option>)}</select></label>}
    {typeof list === 'string' && <p role="alert" className="text-xs text-amber-200">Segments could not be listed: {list}</p>}
    {shared.length > 0 && <div className="rounded-lg border border-white/10 p-3 text-xs text-slate-400"><p>{own.length ? 'These CDP segments' : 'No CDP segment is limited to this brand yet. These'} hold customers of every brand, so they cannot be chosen here. In the CDP, open the segment and limit it to this brand, or make a copy that is.</p>
      <ul className="mt-2 space-y-1">{shared.filter(({ people }) => people !== null).map((segment) => <li key={segment.id} className="text-slate-300">{segment.name}: {sizeOf(segment)}, all brands together</li>)}{shared.some(({ people }) => people === null) && <li>{shared.filter(({ people }) => people === null).length} more without a size</li>}</ul></div>}
    {list && typeof list === 'object' && !own.length && !shared.length && <p className="text-xs text-slate-400">The CDP has no segment for this brand yet.</p>}
    {known ? null : own.length ? <><input type="hidden" name="segmentId" value={chosen.segmentId ?? ''} /><input type="hidden" name="segmentName" value={chosen.segmentName ?? ''} /></> : <div className="grid gap-3 sm:grid-cols-4">{byHand}</div>}
  </div>;
}
