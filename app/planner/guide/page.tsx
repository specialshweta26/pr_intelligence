import Link from 'next/link';
import { Fragment } from 'react';
import { HiddenFields, RelationForm } from '@/app/media/relation-form';
import { fieldClass } from '@/app/media/relation-styles';
import { link, Section } from '@/components/insight-kit';
import { EmptyState, PageHeader } from '@/components/ui';
import { GUIDE, guideFields, guideOf } from '@/lib/brand-guide';
import { brandName } from '@/lib/brand-name';
import { aiStatus } from '@/lib/claude';
import { getCurrentProject } from '@/lib/data';
import { editorOf } from '@/lib/youtube/access';
import { readGuide, updateGuide } from '../actions';
import { PlannerTabs } from '../parts';

export const metadata = { title: 'Brand guide' };
export const dynamic = 'force-dynamic';

export default async function GuidePage() {
  const project = await getCurrentProject();
  if (!project) return <EmptyState message="Select a brand to see its guide." />;
  const [guide, canEdit, ai] = await Promise.all([guideOf(project), editorOf(project.id).then(Boolean), aiStatus()]);
  const name = brandName(project.name);
  return <div className="space-y-5">
    <PageHeader title="Brand guide" subtitle={`How ${name} speaks and looks. Campaign copy written with AI follows it, and copy is checked against it before approval.`} />
    <PlannerTabs here="/planner/guide" projectId={project.id} />
    {canEdit ? <>
      <Section title="Fill it from guidelines you already have" note="Paste a brand book, website text or an old brief. The AI sorts it into the empty fields below and replaces nothing you wrote.">
        {ai.ready ? <RelationForm key={project.id} action={readGuide} label="Sort into the guide"><HiddenFields fields={{ projectId: project.id }} />
          <textarea name="pasted" aria-label="Your guidelines" rows={5} maxLength={20_000} className={fieldClass} /><p className="text-xs text-slate-500">The pasted text is sent to the AI provider chosen in Settings. The original is not kept.</p></RelationForm>
          : <p className="text-sm text-slate-400">AI is off: {ai.hasKey ? 'the AI spending limit is reached.' : 'no AI key is set.'} Fill in the fields below yourself. <Link href="/settings" className={link}>Settings</Link></p>}
      </Section>
      <Section title={`${name}’s guide`}><RelationForm action={updateGuide} label="Save guide" className="space-y-4">
        <Fragment key={JSON.stringify([project.id, guide])}><HiddenFields fields={{ projectId: project.id }} />
          <div className="grid gap-4 lg:grid-cols-2">{guideFields.map((field) => { const [label, help, max] = GUIDE[field]; return <label key={field} className="grid content-start gap-1 text-sm text-slate-200">{label}<span className="text-xs text-slate-400">{help}</span>
            <textarea name={field} rows={4} maxLength={max} defaultValue={guide[field]} className={fieldClass} /></label>; })}</div></Fragment>
      </RelationForm></Section></>
      : <Section title={`${name}’s guide`} note="Only an admin or the brand’s owner can change it."><dl className="grid gap-4 lg:grid-cols-2">{guideFields.map((field) => <div key={field}><dt className="text-sm text-slate-200">{GUIDE[field][0]}</dt><dd className="mt-1 whitespace-pre-line text-sm text-slate-400">{guide[field] || 'Not written yet.'}</dd></div>)}</dl></Section>}
  </div>;
}
