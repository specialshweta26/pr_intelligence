import Link from 'next/link';
import { getAgilitasScope } from '@/lib/agilitas-scope-server';
import { agilitasEvidenceHref } from '@/lib/agilitas-evidence';
import { RelationForm } from '@/app/media/relation-form';
import { fieldClass } from '@/app/media/relation-styles';
import { getCurrentUser, isAdmin } from '@/lib/auth';
import { eventKinds } from '@/lib/event-kinds';
import { isDemoMode } from '@/lib/session';
import { getCurrentProject } from '@/lib/data';
import { getTimeline } from '@/lib/timeline';
import { claudeAvailable } from '@/lib/claude';
import { PageHeader, EmptyState } from '@/components/ui';
import { getT } from '@/lib/i18n';
import { TimelineView } from '@/components/timeline-view';
import { SectionTabs } from '@/components/section-tabs';

import { addTimelineEvent } from './actions';

export const metadata = { title: 'Timeline' };

export default async function TimelinePage() {
  const t = await getT();
  const project = await getCurrentProject();
  if (!project) return <EmptyState message={t('ui.noProject', 'No project configured.')} />;
  const [events, scope, user] = await Promise.all([getTimeline(project.id), getAgilitasScope(), getCurrentUser()]);
  const canEdit = !isDemoMode() && Boolean(user) && (isAdmin(user) || project.ownerId === user?.id);

  return (
    <>
      <SectionTabs group="story" />
      <PageHeader
        title={t('page.timeline.title', 'Timeline')}
        subtitle={t('page.timeline.subtitle', 'The historical memory of your monitoring: salient events, extracted daily by AI. It grows on its own over time.')}
      />
      <Link href={agilitasEvidenceHref(project.id, scope, { kind: 'article' })} className="mb-4 inline-block text-sm text-sky-300 hover:underline">Open news evidence</Link>
      {canEdit && <details className="panel mb-5 p-4">
        <summary className="cursor-pointer text-sm font-semibold">Add a launch, campaign or incident</summary>
        <RelationForm action={addTimelineEvent} label="Add event" className="mt-3 grid gap-3 sm:grid-cols-[10rem_10rem_minmax(0,1fr)] [&>button]:w-fit">
          <input type="hidden" name="projectId" value={project.id} />
          <label className="grid gap-1 text-xs text-slate-400">Date<input type="date" name="date" required className={fieldClass} /></label>
          <label className="grid gap-1 text-xs text-slate-400">Type<select name="kind" className={fieldClass}>
            {Object.entries(eventKinds).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}</select></label>
          <label className="grid gap-1 text-xs text-slate-400">Title<input name="title" required maxLength={200} className={fieldClass} /></label>
          <label className="grid gap-1 text-xs text-slate-400 sm:col-span-3">Note (optional)<input name="description" maxLength={400} className={fieldClass} /></label>
        </RelationForm>
        <p className="mt-2 text-xs text-slate-400">Events you add are marked on this brand’s trend charts.</p>
      </details>}
      {scope?.source ? <EmptyState message="Saved events have no source attribution. Open news evidence to see articles for this source." /> : <TimelineView
        events={events.map((e) => ({
          id: e.id,
          date: e.eventDate,
          title: e.title,
          description: e.description,
          importance: e.importance, kind: e.kind,
        }))}
        canGenerate={await claudeAvailable()} canEdit={canEdit} projectId={project.id}
      />}
    </>
  );
}
