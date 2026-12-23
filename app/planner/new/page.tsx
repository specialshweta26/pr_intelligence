import { HiddenFields, RelationForm } from '@/app/media/relation-form';
import { fieldClass } from '@/app/media/relation-styles';
import { EmptyState, PageHeader } from '@/components/ui';
import { getAgilitasScope } from '@/lib/agilitas-scope-server';
import { brandName } from '@/lib/brand-name';
import { CHANNELS } from '@/lib/campaign-content';
import { GOALS } from '@/lib/campaign-planner';
import { getCurrentProject } from '@/lib/data';
import { intelligenceScope } from '@/lib/intelligence-scope';
import { editorOf } from '@/lib/youtube/access';
import { startPlan } from '../actions';
import { PlannerTabs, TargetFields } from '../parts';

export const metadata = { title: 'Create campaign' };
export const dynamic = 'force-dynamic';

export default async function NewCampaignPage() {
  const [project, given] = await Promise.all([getCurrentProject(), getAgilitasScope()]);
  if (!project) return <EmptyState message="Select a brand to create a campaign." />;
  const name = brandName(project.name);
  const scope = given ?? intelligenceScope({});
  const head = <><PageHeader title="Create campaign" subtitle={`For ${name}. Everything except the name and goal can be filled in later.`} /><PlannerTabs here="/planner/new" projectId={project.id} /></>;
  if (!await editorOf(project.id)) return <div className="space-y-5">{head}<EmptyState message="Only an admin or the brand’s owner can create a campaign." /></div>;
  const label = 'grid gap-1 text-xs text-slate-400';
  return <div className="space-y-5">{head}
    <section className="panel p-4"><RelationForm key={project.id} action={startPlan} label="Create campaign" className="space-y-6">
      <HiddenFields fields={{ projectId: project.id, market: scope.market }} />
      <div className="grid gap-3 sm:grid-cols-4">
        <label className={`${label} sm:col-span-3`}>Campaign name<input name="name" required maxLength={160} className={fieldClass} /></label>
        <label className={label}>Goal<select name="goal" className={fieldClass}>{Object.entries(GOALS).map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select></label>
        <label className={`${label} sm:col-span-4`}>What it is about: the product, offer or story<textarea name="reason" rows={3} maxLength={600} className={fieldClass} /></label>
        <label className={`${label} sm:col-span-2`}>Who it is for<textarea name="audience" rows={3} maxLength={3000} className={fieldClass} /></label>
        <label className={`${label} sm:col-span-2`}>What to say<textarea name="message" rows={3} maxLength={3000} className={fieldClass} /></label>
        <label className={label}>First day<input type="date" name="startDate" className={fieldClass} /></label>
        <label className={label}>Last day<input type="date" name="endDate" className={fieldClass} /></label>
        <label className={`${label} sm:col-span-2`}>Budget and limits (only the owner and admins see it)<input name="budget" maxLength={300} className={fieldClass} /></label>
      </div>
      <fieldset><legend className="mb-2 text-xs text-slate-400">What to write for it. You can add more later, and write each one yourself or with AI.</legend>
        <div className="grid gap-2 sm:grid-cols-3">{Object.entries(CHANNELS).map(([key, { label: text }]) => <label key={key} className="flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm text-slate-200"><input type="checkbox" name="channel" value={key} />{text}</label>)}</div></fieldset>
      <TargetFields />
    </RelationForm>
      <p className="mt-4 text-xs text-slate-500">The app plans, writes and measures. It does not publish posts, send emails, start ads or spend money.</p></section>
  </div>;
}
