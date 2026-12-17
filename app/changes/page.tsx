import Link from 'next/link';
import { agilitasEvidenceHref } from '@/lib/agilitas-evidence';
import { Count } from '@/components/insight-kit';
import { getIntelligenceOverview, hasBaseline } from '@/lib/intelligence-query';
import { getAgilitasScope } from '@/lib/agilitas-scope-server';
import { PageHeader, EmptyState } from '@/components/ui';
import { getT } from '@/lib/i18n';
import { getCurrentProject } from '@/lib/data';
import { getCurrentUser } from '@/lib/auth';
import { brandContext } from '@/lib/intelligence-context';
import { claudeAvailable } from '@/lib/claude';
import { getMeta } from '@/lib/db';
import { isDemoMode } from '@/lib/session';
import { GenerateMd } from '@/components/generate-md';
import { compareCacheKey, isOne8Project } from '@/lib/one8-coverage';

export const metadata = { title: 'What changed' };

export default async function ChangesPage() {
  const t = await getT();
  const project = await getCurrentProject();
  if (!project) return <EmptyState message={t('ui.noProject', 'No project configured.')} />;
  const scope = await getAgilitasScope();
  if (scope) {
    const user = await getCurrentUser();
    const context = user ? await brandContext(project, scope, user) : { project, scope };
    const [totals, baseline] = await Promise.all([getIntelligenceOverview(context), hasBaseline(context)]);
    const counts = totals.find(({ section }) => section === 'coverage');
    return <>
      <PageHeader title="What changed" subtitle="Compare the selected dates with the preceding period of equal length." />
      <div className="panel mb-4 p-4 text-sm text-slate-300">
        <p><strong><Count value={counts?.value ?? 0} href={agilitasEvidenceHref(project.id, scope)} label="items in the selected period" /></strong> matching items in the selected period</p>
        <p className="mt-1"><strong><Count value={counts?.previous ?? 0} href={agilitasEvidenceHref(project.id, scope, { period: 'custom', start: scope.previousStart, end: scope.previousEnd })} label="items in the preceding period" /></strong> in the preceding period</p>
        {!baseline && <p className="mt-1 text-xs text-slate-400">Agilitas Brand Intelligence was not collecting yet when the preceding period began, so these two totals are not comparable.</p>}
        <Link href={agilitasEvidenceHref(project.id, scope)} className="mt-3 inline-block text-sky-300 hover:underline">Open matching evidence</Link>
      </div>
    </>;
  }
  const one8 = isOne8Project(project);
  const key = compareCacheKey(project);
  const cached = await getMeta<string>(key);

  return (
    <>
      <PageHeader
        title={t('page.changes.title', 'What changed')}
        subtitle={one8 ? 'one8 coverage in the last 7 days versus the previous 7 days'
          : t('page.changes.subtitle', 'Smart comparison: the last 7 days vs the previous 7, explained in words')}
      />
      {await claudeAvailable() && !isDemoMode() ? (
        <GenerateMd
          key={key}
          endpoint="/api/compare"
          responseKey="comparison"
          buttonLabel="Generate the weekly comparison"
          busyLabel="Comparing the two weeks…"
          hint="The comparison is computed once a day (~2 cents); later requests are free."
          initial={cached ?? null}
        />
      ) : (
        <EmptyState message={isDemoMode()
          ? '✨ The weekly comparison is a live AI feature — self-host with your own Anthropic key to try it.'
          : 'You need the Claude API key for the smart comparison.'} />
      )}
    </>
  );
}
