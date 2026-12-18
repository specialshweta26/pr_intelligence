import Link from 'next/link';
import { EmptyState, PageHeader } from '@/components/ui';
import { getCurrentUser, isAdmin } from '@/lib/auth';
import { brandName } from '@/lib/brand-name';
import { EMV_ASSUMPTIONS } from '@/lib/emv';
import { newsReachTable, showDuration, trafficBreakdown, VISITS_PER_VISITOR } from '@/lib/news-views';
import { outletList } from '@/lib/outlets';
import { portfolioProjects } from '@/lib/portfolio';
import { prIntelligence } from '@/lib/pr-intelligence';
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
  const full = (n: number) => Math.round(n).toLocaleString('en-IN');
  /** Each outlet's figures worked out step by step, shown when the reach cell is pointed at. */
  const detail = (outlet: Parameters<typeof trafficBreakdown>[0]) => {
    const steps = trafficBreakdown(outlet);
    if (!steps) return '';
    return [`Monthly visits: ${full(steps.visits)}`,
      steps.pageviews !== null && `Pageviews: ${full(steps.pageviews)}`,
      steps.bounced !== null && `Bounced visits: ${full(steps.bounced)}`,
      steps.engaged !== null && `Engaged visits: ${full(steps.engaged)}`,
      steps.engagedPageviews !== null && `Engaged pageviews: ${full(steps.engagedPageviews)}`,
      steps.pagesPerEngagedVisit !== null && `Pages per engaged visit: ${steps.pagesPerEngagedVisit.toFixed(2)}`,
      steps.visitors.measured ? `Unique visitors (measured): ${full(steps.visitors.low)}` : `Unique visitors: ${full(steps.visitors.low)} to ${full(steps.visitors.high)}`,
    ].filter(Boolean).join('\n');
  };
  const example = trafficBreakdown({ audience: 59_500_000, pagesPerVisit: 2.03, bounceRate: 53.57, uniqueVisitors: null })!;
  const blank = { domain: '', pagesPerVisit: '', indiaShare: '', bounceRate: '', visitDuration: '', uniqueVisitors: '' };
  const rows = new Map<string, OutletRow>(rated.map((outlet) => [outlet.key, {
    key: outlet.key, name: outlet.name, domain: outlet.domain ?? '', tier: String(outlet.tier ?? ''), category: outlet.category ?? '',
    audience: outlet.audience?.toLocaleString('en-IN') ?? '', audienceSource: outlet.audienceSource ?? '',
    pagesPerVisit: outlet.pagesPerVisit?.toString() ?? '', indiaShare: outlet.indiaShare?.toString() ?? '',
    bounceRate: outlet.bounceRate?.toString() ?? '', visitDuration: outlet.visitDuration ? showDuration(outlet.visitDuration) : '',
    uniqueVisitors: outlet.uniqueVisitors?.toLocaleString('en-IN') ?? '', views: views(outlet.key), detail: detail(outlet), coverage: [],
  }]));
  const reports = await Promise.all(shown.map(async (project) => ({ project, report: await prIntelligence(project, 45) })));
  for (const { project, report } of reports) for (const { key, name, count } of report.publications) {
    if (name === 'Unknown publication') continue;
    const row = rows.get(key) ?? { key, name, tier: '', category: '', audience: '', audienceSource: '', ...blank, views: views(key), detail: '', coverage: [] };
    row.coverage.push({ brand: brandName(project.name), count, href: agilitasEvidenceHref(project.id, scope, {
      coverage: 'all', giorni: scope ? undefined : 45, ids: (report.ids[`publication:${key}`] ?? []).slice(0, 400).join(',') }, '/listening') });
    rows.set(key, row);
  }
  const total = (row: OutletRow) => row.coverage.reduce((sum, { count }) => sum + count, 0);
  const list = [...rows.values()].sort((a, b) => total(b) - total(a) || a.name.localeCompare(b.name));
  const tiered = list.filter(({ tier }) => tier).length;

  return <>
    <PageHeader title="Outlets" subtitle={`${tiered} of ${list.length} outlets have a tier. Ratings apply to every brand. Article counts are editorial coverage, ${scope ? `${scope.start} to ${scope.end} IST` : 'last 45 days'}.`} />
    <p className="mb-4 text-sm text-slate-400">Enter an audience only when you have a figure from a source you can name, such as a media kit or a measurement provider.
      Articles from an outlet’s website count as that outlet, whatever name their feed gives it.
      Potential reach per article is the outlet’s unique monthly visitors: the measured figure when entered, otherwise monthly visits ÷ 5.4 to ÷ 3.7 (Similarweb’s news benchmark), times the India share when known.
      Earned media value counts each article at this reach. Bounce rate, visit duration and pages per visit are shown for context.{' '}
      <Link href={agilitasEvidenceHref(shown[0]?.id ?? 0, scope, {}, '/media/intelligence')} className="text-sky-300 hover:underline">See coverage by tier</Link></p>
    <details className="panel mb-4 px-4 py-3 text-sm text-slate-300">
      <summary className="cursor-pointer font-medium">How these figures are worked out</summary>
      <p className="mt-2 text-xs text-slate-400">Example: an outlet with {full(example.visits)} monthly visits, 2.03 pages per visit and a 53.57% bounce rate. Point at an outlet’s potential reach to see its own figures.</p>
      <table className="mt-2 w-full max-w-3xl text-left text-xs"><tbody className="divide-y divide-white/5">
        {([
          ['Pageviews', 'Monthly visits × pages per visit', full(example.pageviews!)],
          ['Bounced visits', 'Monthly visits × bounce rate. A bounce is a one-page visit, so each is also one pageview', full(example.bounced!)],
          ['Engaged visits', 'Monthly visits × (1 − bounce rate)', full(example.engaged!)],
          ['Engaged pageviews', 'Pageviews − bounced visits', full(example.engagedPageviews!)],
          ['Pages per engaged visit', 'Engaged pageviews ÷ engaged visits', example.pagesPerEngagedVisit!.toFixed(2)],
          ['Unique monthly visitors', `Monthly visits ÷ ${VISITS_PER_VISITOR.low} (low) to ÷ ${VISITS_PER_VISITOR.high} (high): Similarweb’s benchmark of how often a news reader visits in a month. A measured figure replaces the range`, `${full(example.visitors.low)} to ${full(example.visitors.high)}`],
        ] as const).map(([label, formula, value]) => <tr key={label}><th scope="row" className="py-1.5 pr-3 font-medium">{label}</th><td className="pr-3 text-slate-400">{formula}</td><td className="text-right tabular-nums">{value}</td></tr>)}
      </tbody></table>
      <p className="mt-2 text-xs text-slate-400">Earned media value counts each article at the outlet’s unique monthly visitors, times the share of visits from India when entered: unique visitors ÷ 1,000 × ₹{EMV_ASSUMPTIONS.cpmNews} × 1 if positive, 0.5 if neutral, 0 if negative.
        For the example, that is ₹{full(example.visitors.low / 1000 * EMV_ASSUMPTIONS.cpmNews)} to ₹{full(example.visitors.high / 1000 * EMV_ASSUMPTIONS.cpmNews)} for a positive article. Bounce rate, visit duration and pages per visit are shown for context and do not change the value.</p>
    </details>
    {list.length ? <OutletForm rows={list} editable={isAdmin(user) && !isDemoMode()} />
      : <EmptyState message="No publications were found in this period. Choose a longer one." />}
  </>;
}
