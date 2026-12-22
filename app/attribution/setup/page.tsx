import Link from 'next/link';
import { Section } from '@/components/insight-kit';
import { EmptyState, PageHeader } from '@/components/ui';
import { ActionForm } from '@/app/youtube/action-form';
import { button, field, primary } from '@/app/youtube/parts';
import { connectedBrands } from '@/lib/attribution';
import { brandName } from '@/lib/brand-name';
import { getCurrentProject, getProjects } from '@/lib/data';
import { adminUser } from '@/lib/youtube/access';
import { removeKey, saveKey } from '../actions';

export const metadata = { title: 'Order attribution setup' };
export const dynamic = 'force-dynamic';

export default async function AttributionSetupPage() {
  const [project, projects, admin] = await Promise.all([getCurrentProject(), getProjects(), adminUser()]);
  if (!project) return <EmptyState message="Select a brand first." />;
  if (!admin) return <><PageHeader title="Order attribution setup" /><EmptyState message="Admins only." /></>;
  const connected = await connectedBrands();
  const name = brandName(project.name);
  const own = connected[project.id];
  return <div className="space-y-5">
    <PageHeader title="Order attribution setup" subtitle="Each brand reads its own store with its own key. A brand without one keeps its place here until you add it." />
    <Section title="Brands"><div className="overflow-x-auto"><table className="w-full min-w-[520px] text-sm"><thead className="border-b border-white/10 text-left text-xs text-slate-400"><tr>{['Brand', 'Status', 'Store'].map((label) => <th key={label} scope="col" className="py-2 pr-3 font-medium">{label}</th>)}</tr></thead>
      <tbody className="divide-y divide-white/5">{projects.map(({ id, name: full }) => <tr key={id}><th scope="row" className="py-2 pr-3 text-left font-medium"><Link href={`/attribution/setup?rs=1&brand=${id}`} aria-current={id === project.id || undefined} className="text-slate-200 hover:text-sky-300 hover:underline">{brandName(full)}</Link></th>
        <td className={`pr-3 ${connected[id] ? 'text-emerald-300' : 'text-slate-400'}`}>{connected[id] ? 'Key saved' : 'Not connected'}</td><td className="text-slate-300">{connected[id]?.join(', ') ?? '—'}</td></tr>)}</tbody></table></div></Section>
    <Section title={own ? `${name}’s key` : `Connect ${name}`} note="The key is tried once before it is saved. It is stored encrypted, used only on the server and never shown again.">
      <ActionForm key={project.id} action={saveKey} className="max-w-xl space-y-3 text-sm">
        <input type="hidden" name="projectId" value={project.id} />
        <label className="block text-slate-300">{own ? 'New key' : 'CDP key'}<input name="key" type="password" required autoComplete="off" spellCheck={false} className={`${field} mt-1 w-full`} /></label>
        <label className="flex items-center gap-2 text-slate-300"><input type="checkbox" name="several" /> The key reads several stores, and all of them belong to {name}</label>
        <button className={primary}>{own ? 'Replace key' : 'Check and save'}</button>
      </ActionForm>
      {own && <ActionForm key={`remove-${project.id}`} action={removeKey} className="mt-3"><input type="hidden" name="projectId" value={project.id} /><button className={button}>Remove key</button></ActionForm>}
      <p className="mt-4 text-xs text-slate-400">In the Commerce CDP, an owner or admin makes an “MCP + API” token limited to {name}. One that covers several brands is refused, because their orders would be mixed.</p>
    </Section>
  </div>;
}
