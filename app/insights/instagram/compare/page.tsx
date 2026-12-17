import Link from 'next/link';
import { adShare, changeText, percent, shareText } from '@/components/instagram-report';
import { Count, Section, ToneBar, fmt, link } from '@/components/insight-kit';
import { EmptyState, PageHeader } from '@/components/ui';
import { getCurrentUser } from '@/lib/auth';
import { brandName } from '@/lib/brand-name';
import { instagramComments, instagramReport, instagramTagged, storyTotals } from '@/lib/instagram-report';
import { brandContext, requestScope } from '@/lib/intelligence-context';
import { intelligenceHref, type IntelligenceParams } from '@/lib/intelligence-scope';
import { getOwnedInstagramAccounts } from '@/lib/owned-instagram';
import { portfolioProjects } from '@/lib/portfolio';

export const metadata = { title: 'Instagram, all brands' };
const missing = <span className="text-slate-400">—</span>;

export default async function InstagramComparePage({ searchParams }: { searchParams: Promise<IntelligenceParams> }) {
  const [requested, user, { shown }] = await Promise.all([searchParams.then(requestScope), getCurrentUser(), portfolioProjects()]);
  if (!user || !shown.length) return <EmptyState message="No brands yet. Create a listening project for each brand." />;
  // Every handle is on this page, so filters picked for one brand must not narrow it.
  const scope = { ...requested, source: undefined, market: undefined, account: undefined, format: undefined, kind: undefined, theme: undefined, topic: undefined, sentiment: undefined, q: undefined };
  const brands = await Promise.all(shown.map(async (project) => ({ project, name: brandName(project.name),
    handles: await Promise.all((await getOwnedInstagramAccounts(project)).map(async ({ accountId, username }) => {
      const context = await brandContext(project, { ...scope, account: accountId }, user);
      const [report, comments, tagged] = await Promise.all([instagramReport(project, accountId, scope),
        context.instagramAccounts.includes(accountId) ? instagramComments(project, accountId, scope) : null,
        context.instagramAccounts.includes(accountId) ? instagramTagged(project, accountId, scope) : null]);
      const href = (path: string, filters: Record<string, string | undefined> = {}) => intelligenceHref(path, { ...scope, brand: project.id, account: accountId }, filters);
      return { accountId, label: username ? `@${username}` : accountId, report, comments, tagged, href };
    })) })));
  const handles = brands.flatMap(({ project, name, handles: own }) => own.map((handle) => ({ ...handle, project, brand: name })));
  const unconnected = brands.filter(({ handles: own }) => !own.length);
  const window = handles.find(({ report }) => report.window)?.report.window;
  const page = (handle: typeof handles[number], view?: string) => handle.href('/insights/instagram', { view });
  type Row = { label: string; note?: string; cell: (handle: typeof handles[number]) => React.ReactNode };
  const day = (label: string, metric: Parameters<typeof handles[number]['report']['summary']>[0], note?: string): Row => ({ label, note, cell: ({ report }) => {
    const { total, change } = report.summary(metric);
    return <>{fmt(total)}{change !== null && <span className="block text-xs text-slate-400">{changeText(change)}</span>}</>;
  } });
  const groups: { title: string; rows: Row[] }[] = [
    { title: 'Audience', rows: [
      { label: 'Followers', cell: (handle) => <Count value={handle.report.snapshot?.followers ?? null} href={page(handle, 'audience')} label={`followers of ${handle.label}`} /> },
      day('New followers', 'newFollowers', 'Meta counts them about two days late'), day('Unfollowed', 'unfollows'),
    ] },
    { title: 'Account', rows: [
      window ? { label: 'People reached', note: `Each person once, ${window.start} to ${window.end}`, cell: ({ report }) => fmt(report.window?.reach) }
        : { label: 'People reached a day', note: 'Daily average. Choose 7 or 30 days for the total', cell: ({ report }) => { const { average } = report.summary('reach'); return fmt(average === null ? null : Math.round(average)); } },
      day('Views', 'views'),
      { label: 'Organic views', cell: ({ report }) => fmt(adShare(report)?.organic) },
      { label: 'Views from ads', cell: ({ report }) => { const ads = adShare(report); return ads ? <>{fmt(ads.ads)}<span className="block text-xs text-slate-400">{shareText(ads.share)} of views</span></> : missing; } },
      day('Interactions', 'interactions'), day('Profile visits', 'profileViews'), day('Website clicks', 'websiteClicks'),
    ] },
    { title: 'Posts published in the period', rows: [
      { label: 'Posts', cell: (handle) => <Count value={handle.report.totals.posts} href={page(handle, 'posts')} label={`posts by ${handle.label}`} /> },
      { label: 'Engagement', note: 'Likes and comments', cell: ({ report }) => fmt(report.totals.engagement) },
      { label: 'Engagement per post', cell: ({ report }) => fmt(report.totals.perPost === null ? null : Math.round(report.totals.perPost)) },
      { label: 'Engagement rate', note: 'Engagement ÷ reach of the posts', cell: ({ report }) => percent(report.totals.rate) },
      { label: 'Reel views', cell: ({ report }) => fmt(report.totals.reelViews) },
    ] },
    { title: 'Stories, comments and tags', rows: [
      { label: 'Stories saved', note: 'From the day Agilitas Brand Intelligence started reading them', cell: (handle) => <Count value={handle.report.stories.length} href={page(handle, 'stories')} label={`stories by ${handle.label}`} /> },
      { label: 'Story views', cell: ({ report }) => fmt(storyTotals(report.stories).views) },
      { label: 'Comments and replies', cell: (handle) => handle.comments ? <Count value={handle.comments.all.items} href={handle.href('/intelligence/evidence', { kind: 'audience', interaction: 'comments', market: 'all' })} label={`comments on ${handle.label}`} /> : missing },
      { label: 'Comment tone', cell: (handle) => handle.comments?.all.items ? <ToneBar tally={handle.comments.all} label={handle.label} href={(sentiment) => handle.href('/intelligence/evidence', { kind: 'audience', interaction: 'comments', market: 'all', sentiment })} /> : missing },
      { label: 'Tagged posts', note: 'Posts by other people that tag the handle', cell: (handle) => handle.tagged ? <Count value={handle.tagged.posts.length} href={handle.href('/intelligence/evidence', { kind: 'audience', interaction: 'tag', market: 'all' })} label={`posts that tag ${handle.label}`} /> : missing },
      { label: 'People who tagged it', cell: ({ tagged }) => fmt(tagged?.people.length) },
    ] },
  ];
  return <>
    <PageHeader title="Instagram, all brands" subtitle={`${handles.length} connected ${handles.length === 1 ? 'handle' : 'handles'} · ${scope.start} to ${scope.end} IST. Open a handle for its full report.`} />
    {handles.length > 0 && <Section title="Handles side by side">
      <div className="overflow-x-auto"><table className="w-full text-sm" style={{ minWidth: `${14 + handles.length * 10}rem` }}>
        <thead className="border-b border-white/10"><tr><th scope="col" className="w-56 py-2 pr-3 text-left text-xs font-medium text-slate-400">Figure</th>
          {handles.map((handle) => <th key={handle.accountId} scope="col" className="px-3 text-right font-medium"><Link href={page(handle)} className={link}>{handle.label}</Link><span className="block text-xs font-normal text-slate-400">{handle.brand}</span></th>)}</tr></thead>
        {groups.map(({ title, rows }) => <tbody key={title} className="divide-y divide-white/5">
          <tr><th scope="rowgroup" colSpan={handles.length + 1} className="pb-1 pt-4 text-left text-xs font-semibold text-slate-400">{title}</th></tr>
          {rows.map(({ label, note, cell }) => <tr key={label} className="align-top"><th scope="row" className="py-2 pr-3 text-left font-normal">{label}{note && <span className="block text-xs text-slate-400">{note}</span>}</th>
            {handles.map((handle) => <td key={handle.accountId} className="px-3 py-2 text-right tabular-nums">{cell(handle)}</td>)}</tr>)}
        </tbody>)}
      </table></div>
    </Section>}
    {unconnected.length > 0 && <Section className="mt-5" title="Brands without a connected handle" note="Each needs its Instagram professional account and a Meta token that can read it.">
      <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm">{unconnected.map(({ project, name }) => <li key={project.id}>{name} · <Link className={link} href={`${intelligenceHref('/social-accounts', { ...scope, brand: project.id })}#add-account`}>Connect a handle</Link></li>)}</ul>
    </Section>}
  </>;
}
