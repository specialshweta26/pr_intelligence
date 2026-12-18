import Link from 'next/link';
import { EmptyState, PageHeader } from '@/components/ui';
import { getCurrentUser, isAdmin } from '@/lib/auth';
import { brandName } from '@/lib/brand-name';
import { newsReachTable, showDuration } from '@/lib/news-views';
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
  const table = newsReachTable(rated);
  const short = (n: number) => n >= 1e5 ? `${(n / 1e5).toLocaleString('en-IN', { maximumFractionDigits: 1 })} lakh` : Math.round(n).toLocaleString('en-IN');
  const views = (key: string) => {
    const { low, high, basis } = table.reachFor(key);
    const range = Math.round(low) === Math.round(high) ? short(low) : `${short(low)}–${short(high)}`;
    return `${range}, ${({ outlet: 'from its figures', tier: 'typical for its tier', flat: 'standard figure' } as const)[basis]}`;
  };
  const blank = { pagesPerVisit: '', indiaShare: '', bounceRate: '', visitDuration: '', uniqueVisitors: '' };
  const rows = new Map<string, OutletRow>(rated.map((outlet) => [outlet.key, {
    key: outlet.key, name: outlet.name, tier: String(outlet.tier ?? ''), category: outlet.category ?? '',
    audience: outlet.audience?.toLocaleString('en-IN') ?? '', audienceSource: outlet.audienceSource ?? '',
    pagesPerVisit: outlet.pagesPerVisit?.toString() ?? '', indiaShare: outlet.indiaShare?.toString() ?? '',
    bounceRate: outlet.bounceRate?.toString() ?? '', visitDuration: outlet.visitDuration ? showDuration(outlet.visitDuration) : '',
    uniqueVisitors: outlet.uniqueVisitors?.toLocaleString('en-IN') ?? '', views: views(outlet.key), coverage: [],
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
      Potential reach per article is the outlet’s unique monthly visitors: the measured figure when entered, otherwise monthly visits ÷ 5.4 to ÷ 3.7 (Similarweb’s news benchmark), times the India share when known.
      Earned media value counts each article at this reach. Bounce rate, visit duration and pages per visit are shown for context.{' '}
      <Link href={agilitasEvidenceHref(shown[0]?.id ?? 0, scope, {}, '/media/intelligence')} className="text-sky-300 hover:underline">See coverage by tier</Link></p>
    {list.length ? <OutletForm rows={list} editable={isAdmin(user) && !isDemoMode()} />
      : <EmptyState message="No publications were found in this period. Choose a longer one." />}
  </>;
}
