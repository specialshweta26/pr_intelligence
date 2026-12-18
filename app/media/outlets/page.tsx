import Link from 'next/link';
import { EmptyState, PageHeader } from '@/components/ui';
import { getCurrentUser, isAdmin } from '@/lib/auth';
import { brandName } from '@/lib/brand-name';
import { newsViewTable } from '@/lib/news-views';
import { outletList } from '@/lib/outlets';
import { portfolioProjects } from '@/lib/portfolio';
import { prIntelligence } from '@/lib/pr-intelligence';
import { fold } from '@/lib/query-plan';
import { agilitasEvidenceHref } from '@/lib/agilitas-evidence';
import { getAgilitasScope } from '@/lib/agilitas-scope-server';
import { isDemoMode } from '@/lib/session';
import { OutletForm, type OutletRow } from './outlet-form';

export const metadata = { title: 'Outlets' };

export default async function OutletsPage() {
  const [user, { shown }, rated, scope] = await Promise.all([getCurrentUser(), portfolioProjects(), outletList(), getAgilitasScope()]);
  if (!user) return <EmptyState message="Sign in to see outlets." />;
  const table = newsViewTable(rated);
  const views = (key: string) => {
    const { views: count, basis } = table.viewsFor(key);
    return `${Math.round(count).toLocaleString('en-IN')} ${{ outlet: 'from its figures', tier: 'typical for its tier', flat: 'standard figure' }[basis]}`;
  };
  const blank = { pagesPerVisit: '', indiaShare: '', articlesPerMonth: '', articlesSource: '' };
  const rows = new Map<string, OutletRow>(rated.map((outlet) => [outlet.key, {
    key: outlet.key, name: outlet.name, tier: String(outlet.tier ?? ''), category: outlet.category ?? '',
    audience: outlet.audience?.toLocaleString('en-IN') ?? '', audienceSource: outlet.audienceSource ?? '',
    pagesPerVisit: outlet.pagesPerVisit?.toString() ?? '', indiaShare: outlet.indiaShare?.toString() ?? '',
    articlesPerMonth: outlet.articlesPerMonth?.toLocaleString('en-IN') ?? '', articlesSource: outlet.articlesSource ?? '', views: views(outlet.key), coverage: [],
  }]));
  const reports = await Promise.all(shown.map(async (project) => ({ project, report: await prIntelligence(project, 45) })));
  for (const { project, report } of reports) for (const { key, name, count } of report.publications) {
    if (name === 'Unknown publication') continue;
    const row = rows.get(key) ?? { key, name, tier: '', category: '', audience: '', audienceSource: '', ...blank, views: views(key), coverage: [] };
    row.coverage.push({ brand: brandName(project.name), count, href: agilitasEvidenceHref(project.id, scope, {
      coverage: 'all', giorni: scope ? undefined : 45, ids: report.ids[`publication:${fold(name)}`].slice(0, 400).join(',') }, '/listening') });
    rows.set(key, row);
  }
  const total = (row: OutletRow) => row.coverage.reduce((sum, { count }) => sum + count, 0);
  const list = [...rows.values()].sort((a, b) => total(b) - total(a) || a.name.localeCompare(b.name));
  const tiered = list.filter(({ tier }) => tier).length;

  return <>
    <PageHeader title="Outlets" subtitle={`${tiered} of ${list.length} outlets have a tier. Ratings apply to every brand. Article counts are editorial coverage, ${scope ? `${scope.start} to ${scope.end} IST` : 'last 45 days'}.`} />
    <p className="mb-4 text-sm text-slate-400">Enter an audience only when you have a figure from a source you can name, such as a media kit or a measurement provider.
      Views per article are monthly visits, times the India share when known, times pages per visit (2 if empty), divided by the articles the outlet publishes a month. Earned media value uses them.{' '}
      <Link href={agilitasEvidenceHref(shown[0]?.id ?? 0, scope, {}, '/media/intelligence')} className="text-sky-300 hover:underline">See coverage by tier</Link></p>
    {list.length ? <OutletForm rows={list} editable={isAdmin(user) && !isDemoMode()} />
      : <EmptyState message="No publications were found in this period. Choose a longer one." />}
  </>;
}
