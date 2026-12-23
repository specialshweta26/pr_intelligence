import Link from 'next/link';
import { EmptyState, PageHeader } from '@/components/ui';
import { GOALS } from '@/lib/campaign-planner';
import { coverageUrl } from '@/lib/brand-events';
import { getBrandEvents, getCurrentProject } from '@/lib/data';
import {
  editorialEventItems, getCampaignActivity, getCampaigns, getMediaContacts, positiveId, readEventFilters, webUrl,
} from '@/lib/media-relations';
import { one8LeadLabels } from '@/lib/one8-coverage';
import { publicationName } from '@/lib/pr-intelligence';
import { isDemoMode } from '@/lib/session';
import { editorOf } from '@/lib/youtube/access';
import { addToPlanner, confirmPlacement, createCampaign, logPitch, removePlacement, updatePitch } from '../actions';
import { HiddenFields, RelationForm } from '../relation-form';
import { fieldClass } from '../relation-styles';

export const metadata = { title: 'Pitches & placements' };

const statuses = ['planned', 'sent', 'replied', 'declined'] as const;
const dateLabel = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' });
const dateInput = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Kolkata' });
const href = (campaign?: number, event?: number, filters?: ReturnType<typeof readEventFilters>) => {
  const params = new URLSearchParams();
  if (campaign) params.set('campaign', String(campaign));
  if (event) {
    params.set('event', String(event));
    if (filters?.days) params.set('days', String(filters.days));
    if (filters?.country) params.set('country', filters.country);
    if (filters?.queryId) params.set('query', filters.queryId);
  }
  return `/media/campaigns?${params}`;
};

function PitchStatus({ status }: { status: typeof statuses[number] }) {
  return <label className="block text-xs text-slate-300">Status
    <select name="status" defaultValue={status} className={`${fieldClass} mt-1 capitalize`}>
      {statuses.map((value) => <option key={value} value={value}>{value}</option>)}
    </select>
  </label>;
}

export default async function CampaignsPage({ searchParams }: {
  searchParams: Promise<{ campaign?: string; event?: string; days?: string; country?: string; query?: string }>;
}) {
  const [project, params] = await Promise.all([getCurrentProject(), searchParams]);
  if (!project) return <EmptyState message="Choose a project to open Campaigns." />;
  if (isDemoMode()) return <EmptyState message="Campaigns are available in a signed-in workspace." />;
  const eventId = positiveId(params.event);
  const filters = eventId ? readEventFilters(params.days, params.country, params.query) : readEventFilters(undefined, undefined, undefined);
  const [canEdit, campaigns, contacts, groups] = await Promise.all([
    editorOf(project.id).then(Boolean), getCampaigns(project.id), getMediaContacts(project.id), getBrandEvents(project.id, filters),
  ]);
  const campaign = campaigns.find(({ id }) => id === positiveId(params.campaign)) ?? campaigns[0];
  const event = eventId ? groups.find(({ id }) => id === eventId) : undefined;
  const eventFields = { event: eventId, days: filters.days, country: filters.country, query: filters.queryId };
  const activity = campaign ? await getCampaignActivity(project.id, campaign.id) : null;
  const confirmedKeys = new Set(activity?.placements.map(({ coverageKey }) => coverageKey));
  const confirmedArticleIds = new Set(activity?.placements.map(({ articleId }) => articleId));
  const suggestedEvents = groups.map((group) => ({ group, articles: editorialEventItems(group.items).length }))
    .filter(({ articles }) => articles > 0).slice(0, 10);
  const selectableContacts = [...new Map(contacts.map(({ contact }) => [contact.identity, contact])).values()];
  const articles = event ? editorialEventItems(event.items) : [];
  const campaignFields = { projectId: project.id, campaignId: campaign?.id };

  const goalField = <label className="block text-xs text-slate-300">Goal
    <select name="goal" className={`${fieldClass} mt-1`}>{Object.entries(GOALS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
  </label>;

  return <>
    <PageHeader title="Pitches & placements" subtitle={`${project.name} · Log pitches and confirm editorial coverage from Listening event groups.`} />
    <div className="mb-4 flex flex-wrap gap-4 text-sm">
      <Link className="text-sky-300 hover:underline" href={`/planner?rs=1&brand=${project.id}`}>Campaign planner</Link>
      <Link className="text-sky-300 hover:underline" href="/media/lists">Media Lists</Link>
      <Link className="text-sky-300 hover:underline" href="/listening?coverage=events">Browse Listening events</Link>
    </div>
    <div className="grid gap-4 xl:grid-cols-[21rem_minmax(0,1fr)]">
      <aside className="panel h-fit space-y-4 p-4">
        <div>
          <h2 className="text-sm font-semibold">Campaigns</h2>
          <p className="mb-2 text-xs text-slate-400">The same campaigns as in the Campaign planner.</p>
          {campaigns.length ? <nav aria-label="PR campaigns" className="space-y-1">
            {campaigns.map((item) => <Link key={item.id} href={href(item.id, eventId, filters)} aria-current={item.id === campaign?.id ? 'page' : undefined}
              className={`block rounded-lg px-3 py-2 text-sm ${item.id === campaign?.id ? 'bg-sky-400/15 text-sky-200' : 'text-slate-300 hover:bg-white/5'}`}>{item.name}{item.planId === null && <span className="block text-xs text-slate-400">Not in the planner</span>}</Link>)}
          </nav> : <p className="text-sm text-slate-400">Create a campaign to start logging outreach and coverage.</p>}
        </div>
        <RelationForm action={createCampaign} label="Create campaign">
          <HiddenFields fields={{ projectId: project.id, ...eventFields }} />
          <label className="block text-xs text-slate-300">Campaign name
            <input name="name" maxLength={100} required className={`${fieldClass} mt-1`} placeholder="e.g. India footwear launch" />
          </label>
          <label className="block text-xs text-slate-300">Objective (optional)
            <textarea name="objective" maxLength={600} rows={2} className={`${fieldClass} mt-1`} />
          </label>
          {canEdit ? goalField : <p className="text-xs text-slate-400">Only the brand’s owner or an admin can add it to the planner.</p>}
        </RelationForm>
      </aside>

      <div className="space-y-4">
        {(eventId || campaign) && <section className="panel p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold">Confirm coverage from an event</h2>
            {eventId && <Link href={href(campaign?.id)} className="text-xs text-sky-300 hover:underline">Choose another event</Link>}
          </div>
          {event ? <>
            <p className="mt-2 text-sm font-medium">{event.title}</p>
            <p className="mt-1 text-xs text-slate-400">
              Confirm each editorial article you want to include. Link a pitch when you have evidence that it contributed to the coverage.
            </p>
            {!campaign && <p className="mt-2 text-sm text-slate-300">Create a campaign to confirm articles from this event.</p>}
            {articles.length ? <ul className="mt-2 divide-y divide-white/10">
              {articles.map(({ mention, lead }) => {
                const url = webUrl(mention.url);
                const title = (mention.title || mention.content).slice(0, 300) || 'Untitled article';
                const confirmed = confirmedArticleIds.has(mention.id) || confirmedKeys.has(coverageUrl(url) ?? `${mention.source}:${mention.externalId}`);
                return <li className="py-3" key={mention.id}>
                  {url ? <a href={url} target="_blank" rel="noreferrer" className="text-sm text-sky-300 hover:underline">{title}</a>
                    : <p className="text-sm">{title}</p>}
                  <p className="text-xs text-slate-400">{publicationName(mention)} · {dateLabel.format(mention.publishedAt)}{event.one8 && ` · ${one8LeadLabels[lead]}`}</p>
                  {confirmed ? <p className="mt-2 text-xs text-emerald-300">Confirmed for this campaign</p>
                    : campaign && <RelationForm action={confirmPlacement} label="Confirm placement" secondary className="mt-2 flex flex-wrap items-end gap-2">
                      <HiddenFields fields={{ ...campaignFields, ...eventFields, articleId: mention.id }} />
                      <label className="text-xs text-slate-300">Related pitch (optional)
                        <select name="pitchId" className={`${fieldClass} mt-1`}>
                          <option value="">No pitch linked</option>
                          {activity?.pitches.filter(({ status }) => status !== 'planned').map((pitch) =>
                            <option value={pitch.id} key={pitch.id}>{pitch.subject} · {pitch.recipient}</option>)}
                        </select>
                      </label>
                    </RelationForm>}
                </li>;
              })}
            </ul> : <p className="mt-2 text-sm text-slate-400">This event has no editorial articles to confirm.</p>}
          </> : <>
            {eventId && <p className="mt-2 text-sm text-amber-200">That event is no longer available with these filters. Choose a current event or open Listening.</p>}
            {suggestedEvents.length ? <ul className="mt-2 divide-y divide-white/10">
              {suggestedEvents.map(({ group, articles: count }) => <li className="flex flex-wrap justify-between gap-2 py-2 text-sm" key={group.id}>
                <Link href={href(campaign?.id, group.id, filters)} className="text-sky-300 hover:underline">{group.title}</Link>
                <span className="text-xs text-slate-400">{count} editorial {count === 1 ? 'article' : 'articles'}</span>
              </li>)}
            </ul> : <p className="mt-2 text-sm text-slate-400">No recent events with editorial coverage.</p>}
          </>}
        </section>}

        {campaign && activity && <>
          <section className="panel p-4">
            <h2 className="text-sm font-semibold">{campaign.name}</h2>
            {campaign.planId !== null ? <Link href={`/planner/${campaign.planId}?rs=1&brand=${project.id}`} className="text-xs text-sky-300 hover:underline">Open in Campaign planner</Link>
              : canEdit && <RelationForm action={addToPlanner} label="Add to Campaign planner" secondary className="mt-2 flex flex-wrap items-end gap-2"><HiddenFields fields={campaignFields} />{goalField}</RelationForm>}
            {campaign.objective && <p className="mt-1 text-sm text-slate-300">{campaign.objective}</p>}
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              {[['Logged pitches', activity.pitches.length], ['Confirmed placements', activity.placements.length],
                ['Placements linked to a pitch', activity.placements.filter(({ pitchId }) => pitchId !== null).length]].map(([label, count]) =>
                <div key={label} className="rounded-lg bg-white/5 px-3 py-2">
                  <p className="text-xs text-slate-400">{label}</p><p className="text-xl font-semibold tabular-nums">{count}</p>
                </div>)}
            </div>
          </section>
          <section className="panel p-4">
            <h2 className="mb-2 text-sm font-semibold">Pitch log</h2>
            <details className="mb-3">
              <summary className="cursor-pointer text-sm text-sky-300">Log a pitch</summary>
              <RelationForm action={logPitch} label="Save pitch" className="mt-3 space-y-3">
                <HiddenFields fields={campaignFields} />
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="text-xs text-slate-300">Media list contact
                    <select name="contactId" className={`${fieldClass} mt-1`}>
                      <option value="">Enter a recipient below</option>
                      {selectableContacts.map((contact) => <option key={contact.id} value={contact.id}>{contact.name} · {contact.outlet}</option>)}
                    </select>
                  </label>
                  <label className="text-xs text-slate-300">Other recipient
                    <input name="recipient" maxLength={250} className={`${fieldClass} mt-1`} placeholder="Name or outlet" />
                  </label>
                  <label className="text-xs text-slate-300">Subject<input name="subject" required maxLength={200} className={`${fieldClass} mt-1`} /></label>
                  <label className="text-xs text-slate-300">Activity date<input name="date" type="date" required
                    defaultValue={dateInput.format(new Date())} className={`${fieldClass} mt-1`} /></label>
                  <PitchStatus status="sent" />
                  <label className="text-xs text-slate-300">Notes (optional)<input name="notes" maxLength={1000} className={`${fieldClass} mt-1`} /></label>
                </div>
                <p className="text-xs text-slate-400">Records outreach activity in Agilitas Brand Intelligence.</p>
              </RelationForm>
            </details>
            {!activity.pitches.length && <p className="text-sm text-slate-400">No pitches logged for this campaign.</p>}
            <ul className="divide-y divide-white/10">
              {activity.pitches.map((pitch) => <li key={pitch.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                <div>
                  <h3 className="text-sm font-medium">{pitch.subject}</h3>
                  <p className="text-xs text-slate-400">{pitch.recipient} · {pitch.activityDate} · <span className="capitalize">{pitch.status}</span></p>
                  {pitch.notes && <p className="mt-1 text-xs text-slate-300">{pitch.notes}</p>}
                </div>
                <RelationForm action={updatePitch} label="Update status" secondary className="flex items-end gap-2">
                  <HiddenFields fields={{ ...campaignFields, pitchId: pitch.id }} />
                  <PitchStatus status={pitch.status} />
                </RelationForm>
              </li>)}
            </ul>
          </section>
          <section className="panel p-4">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-sm font-semibold">Confirmed placements</h2>
              {!!activity.placements.length && <a className="text-xs text-sky-300 hover:underline" href={`/media/campaigns/export?project=${project.id}&campaign=${campaign.id}`}>Export CSV</a>}
            </div>
            {!activity.placements.length && <p className="mt-2 text-sm text-slate-400">Choose an event and confirm an editorial article to add evidence here.</p>}
            <ul className="mt-1 divide-y divide-white/10">
              {activity.placements.map((placement) => {
                const pitch = activity.pitches.find(({ id }) => id === placement.pitchId);
                return <li key={placement.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                  <div>
                    {webUrl(placement.url) ? <a className="text-sm text-sky-300 hover:underline" href={placement.url!} target="_blank" rel="noreferrer">{placement.title}</a>
                      : <p className="text-sm">{placement.title}</p>}
                    <p className="text-xs text-slate-400">{placement.outlet} · {dateLabel.format(placement.publishedAt)}{placement.lead && ` · ${one8LeadLabels[placement.lead]}`}</p>
                    <p className="mt-1 text-xs text-slate-300">{placement.eventTitle}{pitch && ` · Pitch: ${pitch.subject}`}</p>
                  </div>
                  <RelationForm action={removePlacement} label="Undo confirmation" secondary>
                    <HiddenFields fields={{ ...campaignFields, placementId: placement.id }} />
                  </RelationForm>
                </li>;
              })}
            </ul>
          </section>
        </>}
      </div>
    </div>
  </>;
}
