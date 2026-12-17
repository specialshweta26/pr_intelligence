import Link from 'next/link';
import { EmptyState, PageHeader } from '@/components/ui';
import { getCurrentProject } from '@/lib/data';
import { getMediaContacts, getMediaLists, positiveId, webUrl } from '@/lib/media-relations';
import { isDemoMode } from '@/lib/session';
import { createMediaList, removeMediaContact, saveMediaContact } from '../actions';
import { HiddenFields, RelationForm } from '../relation-form';
import { fieldClass } from '../relation-styles';
import { JournalistSearch } from './journalist-search';

export const metadata = { title: 'Media Lists' };

export default async function MediaListsPage({ searchParams }: {
  searchParams: Promise<{ list?: string }>;
}) {
  const [project, params] = await Promise.all([getCurrentProject(), searchParams]);
  if (!project) return <EmptyState message="Choose a project to open Media Lists." />;
  if (isDemoMode()) return <EmptyState message="Media Lists are available in a signed-in workspace." />;
  const lists = await getMediaLists(project.id);
  const list = lists.find(({ id }) => id === positiveId(params.list)) ?? lists[0];
  const contacts = list ? await getMediaContacts(project.id, list.id) : [];
  const indiaPilot = /\b(one8|agilitas)\b/i.test(project.name);

  return <>
    <PageHeader title="Media Lists" subtitle={`${project.name} · Find journalists by beat and share lists with teammates who can access this project.`} />
    <div className="mb-4 flex flex-wrap gap-4 text-sm">
      <Link className="text-sky-300 hover:underline" href="/media/campaigns">Campaigns & placements</Link>
      <Link className="text-sky-300 hover:underline" href="/media/intelligence">PR Intelligence</Link>
    </div>
    <div className="grid gap-4 xl:grid-cols-[21rem_minmax(0,1fr)]">
      <aside className="panel h-fit space-y-4 p-4">
        <div>
          <h2 className="mb-2 text-sm font-semibold">Shared lists</h2>
          {lists.length ? <nav aria-label="Shared media lists" className="space-y-1">
            {lists.map((item) => <Link key={item.id} href={`/media/lists?list=${item.id}`} aria-current={item.id === list?.id ? 'page' : undefined}
              className={`block rounded-lg px-3 py-2 text-sm ${item.id === list?.id ? 'bg-sky-400/15 text-sky-200' : 'text-slate-300 hover:bg-white/5'}`}>{item.name}</Link>)}
          </nav> : <p className="text-sm text-slate-400">Create the first list for this project.</p>}
        </div>
        <RelationForm action={createMediaList} label="Create list">
          <HiddenFields fields={{ projectId: project.id }} />
          <label className="block text-xs text-slate-300">List name
            <input className={`${fieldClass} mt-1`} name="name" maxLength={100} required placeholder={indiaPilot ? 'India footwear and retail' : 'e.g. Industry press'} />
          </label>
        </RelationForm>
      </aside>
      <div className="space-y-4">
        <section className="panel p-4">
          <h2 className="text-sm font-semibold">Find journalists</h2>
          <p className="mb-3 mt-1 text-xs text-slate-400">
            Search the last 90 days of collected articles. Each result includes a recent article by the journalist.
            {list && ` New contacts save to ${list.name}.`}
          </p>
          <JournalistSearch key={`${project.id}:${list?.id ?? ''}`} projectId={project.id} listId={list?.id}
            indiaPilot={indiaPilot} />
        </section>
        {list && <section className="panel p-4">
          <h2 className="text-sm font-semibold">{list.name} <span className="ml-2 font-normal text-slate-400">{contacts.length} {contacts.length === 1 ? 'contact' : 'contacts'}</span></h2>
          {contacts.length === 0 && <p className="mt-2 text-sm text-slate-400">Save a journalist from search or add a contact you already know.</p>}
          <ul className="mt-2 divide-y divide-white/10">
            {contacts.map(({ contact }) => <li key={contact.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
              <div className="min-w-0 break-words">
                <h3 className="text-sm font-semibold">{contact.name}</h3>
                <p className="text-xs text-slate-400">{contact.outlet} · {contact.beat}</p>
                {contact.email && <p className="text-xs text-slate-300">{contact.email}</p>}
                {webUrl(contact.evidenceUrl) && <a className="text-xs text-sky-300 hover:underline" target="_blank" rel="noreferrer" href={contact.evidenceUrl!}>Source article</a>}
                {contact.notes && <p className="mt-1 text-xs text-slate-300">{contact.notes}</p>}
              </div>
              <RelationForm action={removeMediaContact} label="Remove" secondary>
                <HiddenFields fields={{ projectId: project.id, contactId: contact.id }} />
              </RelationForm>
            </li>)}
          </ul>
          <details className="mt-3 border-t border-white/10 pt-3">
            <summary className="cursor-pointer text-sm font-medium text-sky-300">Add a known contact</summary>
            <RelationForm action={saveMediaContact} label="Add contact" className="mt-3 space-y-3">
              <HiddenFields fields={{ projectId: project.id, listId: list.id }} />
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-xs text-slate-300">Name<input name="name" required maxLength={150} className={`${fieldClass} mt-1`} /></label>
                <label className="text-xs text-slate-300">Outlet<input name="outlet" required maxLength={150} className={`${fieldClass} mt-1`} /></label>
                <label className="text-xs text-slate-300">Beat<input name="beat" required maxLength={100} className={`${fieldClass} mt-1`} /></label>
                <label className="text-xs text-slate-300">Professional email (optional)<input name="email" type="email" maxLength={254} className={`${fieldClass} mt-1`} /></label>
                <label className="text-xs text-slate-300">Article URL (optional)<input name="evidence" type="url" maxLength={2048} className={`${fieldClass} mt-1`} /></label>
                <label className="text-xs text-slate-300">Notes (optional)<input name="notes" maxLength={600} className={`${fieldClass} mt-1`} /></label>
              </div>
            </RelationForm>
          </details>
        </section>}
      </div>
    </div>
  </>;
}
