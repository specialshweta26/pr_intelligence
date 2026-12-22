import Link from 'next/link';
import { Section } from '@/components/insight-kit';
import { EmptyState, PageHeader } from '@/components/ui';
import { ActionForm } from '@/app/youtube/action-form';
import { button, dayName, field, primary, stamp } from '@/app/youtube/parts';
import { brandName } from '@/lib/brand-name';
import { getCurrentProject, getProjects } from '@/lib/data';
import { getDb } from '@/lib/db';
import { searchProperties } from '@/lib/db/schema';
import { adminUser, editorOf } from '@/lib/youtube/access';
import { keyAccounts } from '@/lib/search-console/api';
import { addKey, readNow, saveProperty } from '../actions';
import { SearchTabs } from '../parts';

export const metadata = { title: 'Search Console setup' };
export const dynamic = 'force-dynamic';

const WORDS = [
  ['brandTerms', 'Brand names', 'Every spelling and common mistyping. A search with one of them is branded.'], ['peopleTerms', 'People', 'Faces of the brand. Their searches are counted apart.'],
  ['competitorTerms', 'Other brands', 'A search that names one is a comparison.'], ['productTerms', 'Your products', 'One per line: the name, or “Name: word, word”. Common categories are built in.'],
  ['excludeTerms', 'Words about something else', 'For example lottery words for a brand called Lotto.'],
] as const;

export default async function SearchSetupPage() {
  const [project, projects, admin, accounts] = await Promise.all([getCurrentProject(), getProjects(), adminUser(), keyAccounts()]);
  if (!project) return <EmptyState message="Select a brand first." />;
  const [editor, saved] = await Promise.all([editorOf(project.id), getDb().then((db) => db.select().from(searchProperties))]);
  const own = saved.find(({ projectId }) => projectId === project.id);
  const name = brandName(project.name);
  const stateOf = (row: typeof own) => !row ? ['Not connected', 'text-slate-400'] : !row.active ? ['Switched off', 'text-slate-400'] : !accounts.includes(row.account) ? ['Waiting for the key', 'text-amber-300']
    : row.issue ? [`Problem: ${row.issue.replace(/^\w+: /, '')}`, 'text-rose-300'] : !row.readAt ? ['Waiting for its first reading', 'text-amber-300'] : ['Connected', 'text-emerald-300'];
  return <div className="space-y-5">
    <div><PageHeader title="Search Console setup" subtitle="Each brand reads its own property. A brand without one keeps its place here until you add it." /><SearchTabs here="/search/setup" /></div>
    <Section title="Brands">
      <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-sm"><thead className="border-b border-white/10 text-left text-xs text-slate-400"><tr>{['Brand', 'Property', 'Status', 'Days read', 'Last complete day', 'Last reading'].map((label) => <th key={label} className="py-2 pr-3 font-medium">{label}</th>)}</tr></thead>
        <tbody className="divide-y divide-white/5">{projects.map(({ id, name: full }) => { const row = saved.find(({ projectId }) => projectId === id); const [state, color] = stateOf(row); return <tr key={id}>
          <th className="py-2 pr-3 text-left font-medium"><Link href={`/search/setup?rs=1&brand=${id}`} aria-current={id === project.id || undefined} className="text-slate-200 hover:text-sky-300 hover:underline">{brandName(full)}</Link></th>
          <td className="pr-3 text-slate-300">{row?.property ?? '—'}</td><td className={`pr-3 ${color}`}>{state}</td><td className="pr-3 tabular-nums">{row ? Object.keys(row.days).length : '—'}</td><td className="pr-3">{row?.finalDay ? dayName(row.finalDay) : '—'}</td><td>{row?.readAt ? stamp.format(row.readAt) : '—'}</td></tr>; })}</tbody></table></div>
    </Section>

    <div className="grid gap-5 xl:grid-cols-3">
      <Section className="xl:col-span-2" title={own ? `${name}’s property` : `Connect ${name}`}>
        {!editor ? <p className="text-sm text-slate-400">Only an admin or the brand’s owner can change this.</p> : <>
          <ActionForm key={project.id} action={saveProperty} className="space-y-3 text-sm">
            <input type="hidden" name="projectId" value={project.id} />
            <div className="grid gap-3 md:grid-cols-2">
              <label className="block text-slate-300">Property<input name="property" required defaultValue={own?.property} placeholder="sc-domain:example.com" className={`${field} mt-1 w-full`} /></label>
              <label className="block text-slate-300">Service account<input name="account" required type="email" defaultValue={own?.account ?? accounts[0]} list="search-accounts" placeholder="name@project.iam.gserviceaccount.com" className={`${field} mt-1 w-full`} /></label>
              <datalist id="search-accounts">{accounts.map((account) => <option key={account} value={account} />)}</datalist>
              {WORDS.map(([key, label, hint]) => <label key={key} className="block text-slate-300">{label}<span className="block text-xs text-slate-500">{hint}</span>
                <textarea name={key} rows={3} defaultValue={(own?.[key] ?? (key === 'brandTerms' ? [name.toLowerCase()] : [])).join(key === 'productTerms' ? '\n' : ', ')} className={`${field} mt-1 w-full`} /></label>)}
            </div>
            <label className="flex items-center gap-2 text-slate-300"><input type="checkbox" name="active" defaultChecked={own?.active ?? true} /> Read this property every six hours</label>
            {own && <label className="flex items-center gap-2 text-slate-300"><input type="checkbox" name="replace" /> Replace the property, and delete the figures of the old one</label>}
            <button className={primary}>{own ? 'Save' : 'Connect'}</button>
          </ActionForm>
          {own && accounts.includes(own.account) && <ActionForm action={readNow} className="mt-3"><input type="hidden" name="projectId" value={project.id} /><button className={button}>Read now</button></ActionForm>}
        </>}
      </Section>
      <Section title="Service account key" note="One key can read several brands’ properties.">
        <ul className="mb-3 space-y-1 text-sm">{accounts.length ? accounts.map((account) => <li key={account} className="break-all text-slate-300">{account} <span className="text-emerald-300">key saved</span></li>) : <li className="text-slate-400">No key yet.</li>}</ul>
        {admin && <ActionForm action={addKey} className="space-y-2 text-sm"><label className="block text-slate-300">Key file (JSON)<input name="key" type="file" accept="application/json,.json" required className="mt-1 block w-full text-xs text-slate-400" /></label><button className={primary}>Add key</button></ActionForm>}
        <ol className="mt-4 list-decimal space-y-1 pl-5 text-xs text-slate-400">
          <li>In Google Cloud, enable the Google Search Console API and make a JSON key for the service account.</li>
          <li>In Search Console, open the property’s Settings → Users and permissions and add the service account with restricted access.</li>
          <li>Add the key file here. It is stored encrypted, used only on the server and never shown again.</li>
        </ol>
      </Section>
    </div>
  </div>;
}
