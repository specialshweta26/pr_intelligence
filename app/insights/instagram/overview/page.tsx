import Link from 'next/link';
import { InstagramBrandOverview } from '@/components/instagram-brand-overview';
import { EmptyState, PageHeader } from '@/components/ui';
import { getCurrentUser } from '@/lib/auth';
import { brandName } from '@/lib/brand-name';
import { getCurrentProject } from '@/lib/data';
import { adsReport } from '@/lib/instagram-ads';
import { instagramOutside } from '@/lib/instagram-outside';
import { instagramReport, instagramTagged } from '@/lib/instagram-report';
import { brandContext, requestScope } from '@/lib/intelligence-context';
import { intelligenceHref, type IntelligenceParams } from '@/lib/intelligence-scope';
import { marketLabel } from '@/lib/markets';
import { getOwnedInstagramSnapshot, ownedInstagramConnection } from '@/lib/owned-instagram';

export const metadata = { title: 'Instagram overview' };

export default async function InstagramOverviewPage({ searchParams }: { searchParams: Promise<IntelligenceParams> }) {
  const [project, user, requested] = await Promise.all([getCurrentProject(), getCurrentUser(), searchParams.then(requestScope)]);
  if (!project || !user) return <EmptyState message="Select a brand to see its Instagram overview." />;
  if (requested.source && requested.source !== 'instagram') return <EmptyState message="This report covers Instagram. Choose Instagram or All sources in the filters to view it." />;
  const connection = await ownedInstagramConnection(project, requested.account);
  const accountId = connection.accountId ?? undefined;
  // Filters picked on another page must not narrow the figures here.
  const base = { ...requested, brand: project.id, account: accountId, kind: undefined, interaction: undefined, format: undefined, theme: undefined, topic: undefined, sentiment: undefined, q: undefined };
  const { scope, instagramAccounts } = await brandContext(project, base, user);
  const readable = Boolean(accountId && instagramAccounts.includes(accountId));
  const [report, tagged, ads, snapshots] = await Promise.all([accountId ? instagramReport(project, accountId, scope) : null,
    readable && accountId ? instagramTagged(project, accountId, scope) : null, readable ? adsReport(project.id, scope, { platform: 'instagram' }) : null,
    Promise.all(connection.accounts.map((account) => getOwnedInstagramSnapshot(project.id, account.accountId)))]);
  const outside = await instagramOutside(project, scope, tagged, snapshots.flatMap((snapshot) => snapshot?.posts ?? []));
  const page = (path: string, filters: Record<string, string | undefined> = {}) => intelligenceHref(path, base, filters);
  const market = scope.market && scope.market !== 'all' ? marketLabel(scope.market) : null;
  const handle = report?.snapshot?.username ?? connection.accounts.find((account) => account.accountId === accountId)?.username ?? null;

  return <>
    <PageHeader title="Instagram overview" subtitle={`${brandName(project.name)} · ${scope.start} to ${scope.end} IST. What we post and what other people post about us.`} />
    <div className="mb-4 flex flex-wrap gap-x-4 gap-y-2 text-sm">
      {connection.accounts.length > 1 && <nav aria-label="Instagram handles" className="flex flex-wrap gap-3">{connection.accounts.map((account) => <Link key={account.accountId} href={page('/insights/instagram/overview', { account: account.accountId })}
        aria-current={account.accountId === accountId ? 'page' : undefined} className={account.accountId === accountId ? 'font-medium text-slate-100' : 'text-sky-300 hover:underline'}>{account.username ? `@${account.username}` : account.accountId}</Link>)}</nav>}
      <Link href={page('/insights/instagram/compare', { account: undefined })} className="text-sky-300 hover:underline">Compare all brands</Link>
    </div>
    {!report?.snapshot && !outside.posts.length ? <EmptyState message={accountId ? 'Refresh this handle under Instagram performance to load its figures.' : `No Instagram handle is connected for ${brandName(project.name)}, and Agilitas Brand Intelligence has found no Instagram posts about it in this period.`} />
    : <InstagramBrandOverview handle={handle} report={report?.snapshot ? report : null} ads={ads} outside={outside} taggedRead={Boolean(tagged)} market={market} scope={scope} links={{
      handle: (view) => page('/insights/instagram', { view }), tagged: page('/insights/instagram', { view: 'tagged' }),
      hashtags: (sentiment) => page('/intelligence/evidence', { kind: 'post', source: 'instagram', account: undefined, sentiment }),
    }} />}
  </>;
}
