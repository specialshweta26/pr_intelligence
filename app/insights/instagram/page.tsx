import { AdStock } from './ad-stock';
import { Suspense } from 'react';
import Link from 'next/link';
import { GenerateRefresh } from '@/components/generate-refresh';
import { InstagramAudience, InstagramComments, InstagramOverview, InstagramPosts, InstagramStories, InstagramTaggedPosts, instagramViews, type InstagramView } from '@/components/instagram-report';
import { InstagramAds } from '@/components/instagram-ads';
import { InstagramFormatTrend } from '@/components/instagram-format-trend';
import { Section } from '@/components/insight-kit';
import { SubmitButton } from '@/components/submit-button';
import { EmptyState, PageHeader } from '@/components/ui';
import { getCurrentUser, isAdmin } from '@/lib/auth';
import { getCurrentProject } from '@/lib/data';
import { instagramPeriod, publicInstagramFormats } from '@/lib/instagram-format-report';
import { instagramComments, instagramReport, instagramTagged } from '@/lib/instagram-report';
import { savedAdReach } from '@/lib/instagram-ad-reach';
import { adAccountChoices, adPlatforms, adsReport, type AdPlatform } from '@/lib/instagram-ads';
import { brandContext, requestScope } from '@/lib/intelligence-context';
import { intelligenceHref, type IntelligenceParams } from '@/lib/intelligence-scope';
import { canConnectAds, ownedInstagramConnection, ownedInstagramToken } from '@/lib/owned-instagram';
import { chooseInstagramAds, connectOwnedInstagram } from './actions';

export const metadata = { title: 'Instagram performance' };
const localTime = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
const tab = (on: boolean) => `rounded-md px-3 py-1.5 text-sm ${on ? 'bg-sky-500/20 text-sky-200' : 'bg-white/5 text-slate-300 hover:text-slate-100'}`;

export default async function OwnedInstagramPage({ searchParams }: { searchParams: Promise<IntelligenceParams> }) {
  const [project, user, params] = await Promise.all([getCurrentProject(), getCurrentUser(), searchParams]);
  if (!project || !user) return <EmptyState message="Select a project to see owned Instagram analytics." />;
  const scope = { ...await requestScope(params), brand: project.id };
  if (scope.source && scope.source !== 'instagram') {
    return <EmptyState message="This report covers Instagram. Choose Instagram or All sources in the filters to view it." />;
  }
  const text = (name: string) => typeof params[name] === 'string' ? params[name] : undefined;
  const connection = await ownedInstagramConnection(project, scope.account);
  const accountId = connection.accountId ?? undefined;
  const view: InstagramView = Object.hasOwn(instagramViews, text('view') ?? '') ? text('view') as InstagramView : 'overview';
  const context = await brandContext(project, { ...scope, account: accountId }, user);
  const readable = Boolean(accountId && context.instagramAccounts.includes(accountId));
  const base = { ...scope, account: accountId, format: undefined };
  const page = (filters: Record<string, string | undefined> = {}, path = '/insights/instagram') => intelligenceHref(path, base, filters);
  const links = {
    view: (next: InstagramView, filters: Record<string, string | undefined> = {}) => page({ view: next === 'overview' ? undefined : next, ...filters }),
    comments: (filters: Record<string, string | undefined> = {}) => page({ kind: 'audience', interaction: 'comments', market: 'all', ...filters }, '/intelligence/evidence'),
  };
  const editable = (isAdmin(user) || project.ownerId === user.id) && process.env.DEMO_MODE !== '1';
  const [report, comments, tagged] = accountId ? await Promise.all([instagramReport(project, accountId, scope), readable ? instagramComments(project, accountId, scope) : null, readable ? instagramTagged(project, accountId, scope) : null]) : [null, null, null];
  const snapshot = report?.snapshot;
  const days = Math.round((Date.parse(scope.to) - Date.parse(scope.from)) / 86_400_000);
  const period = instagramPeriod(days, new Date(Date.parse(scope.to) - 1));
  const publicFormats = view === 'posts' ? await publicInstagramFormats(project, period, scope.market) : [];
  const ads = view === 'ads' && readable && accountId ? await (async () => {
    const platform = Object.hasOwn(adPlatforms, text('network') ?? '') ? text('network') as AdPlatform : undefined;
    const campaign = text('adcampaign')?.match(/^\d{1,30}$/)?.[0];
    const adDay = text('adday');
    const day = adDay && /^\d{4}-\d{2}-\d{2}$/.test(adDay) && adDay >= scope.start && adDay <= scope.end ? adDay : undefined;
    const [data, allowed, token] = await Promise.all([adsReport(project.id, scope, { platform, campaign, day }),
      editable ? canConnectAds(project, accountId, isAdmin(user)) : false, ownedInstagramToken(project.id, accountId)]);
    // Meta is asked only when there is something to choose, so an ordinary visit stays fast.
    const choosing = editable && (data ? text('connect') === '1' : allowed && token);
    const reach = data && await savedAdReach(data.accounts, day ? { start: day, end: day } : { start: scope.start, end: scope.end }, platform, campaign);
    const reachEndpoint = `/api/insights/instagram/ads/reach?${new URLSearchParams({ start: day ?? scope.start, end: day ?? scope.end, ...(platform ? { network: platform } : {}) })}`;
    return { data, allowed, platform, campaign, day, reach, reachEndpoint, choices: choosing ? await adAccountChoices(project.id, allowed && token ? token : null) : null };
  })() : null;
  const issues = [...snapshot?.issues ?? [], ...report?.insights?.issues ?? []];

  const refresh = view === 'ads' ? { path: '/api/insights/instagram/ads', label: 'Refresh ads' }
    : view === 'comments' || view === 'tagged' ? { path: '/api/insights/instagram/audience', label: 'Refresh comments and tags' }
      : { path: '/api/insights/instagram', label: 'Refresh this handle' };

  return (
    <>
      <PageHeader title="Instagram performance" subtitle={`${snapshot ? `@${snapshot.username} · ` : ''}${project.name} · ${scope.start} to ${scope.end} IST`} />
      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        {connection.accounts.length > 1 && <nav aria-label="Instagram handles" className="flex flex-wrap gap-1">
          {connection.accounts.map((account) => <Link key={account.accountId} href={page({ account: account.accountId, view: view === 'overview' ? undefined : view })}
            aria-current={account.accountId === accountId ? 'page' : undefined} className={tab(account.accountId === accountId)}>{account.username ? `@${account.username}` : account.accountId}</Link>)}
        </nav>}
        <Link href={page({ account: undefined }, '/insights/instagram/compare')} className="text-sky-300 hover:underline">Compare all brands</Link>
        <Link href={page({}, '/insights/instagram/audience')} className="text-sky-300 hover:underline">Community conversations</Link>
        <Link href={page({ account: undefined }, '/social-accounts')} className="text-sky-300 hover:underline">Manage handles</Link>
        {editable && accountId && connection.hasToken && (view !== 'ads' || ads?.data) && <div className="ml-auto">
          <GenerateRefresh endpoint={page({}, refresh.path)} label={refresh.label} busyLabel={view === 'ads' ? 'Reading ads…' : 'Reading Instagram…'} /></div>}
      </div>
      {!connection.hasToken && <p className="mb-4 text-sm text-slate-300">Add a Meta access token under <Link href="/impostazioni/fonti" className="text-sky-300 underline">Sources</Link> to refresh these metrics.</p>}
      {editable && isAdmin(user) && (
        <details open={!connection.accountId || Boolean(params.error) || undefined} className="panel mb-5 p-4">
          <summary className="cursor-pointer text-sm font-medium text-slate-200">Add an Instagram account</summary>
          <p className="mt-2 text-xs text-slate-400">Add each professional account separately using its numeric Meta account ID. The saved Meta token must have access to each account.</p>
          <form action={connectOwnedInstagram} className="mt-3 flex flex-wrap items-end gap-3">
            <input type="hidden" name="projectId" value={project.id} />
            <input type="hidden" name="returnTo" value={page({ account: accountId })} />
            <label className="text-xs text-slate-400">
              Instagram professional account ID
              <input name="accountId" required inputMode="numeric" pattern="[0-9]{5,30}"
                className="mt-1 block w-72 max-w-full rounded-lg border border-[var(--border)] bg-[var(--panel-2)] px-3 py-2 text-sm text-slate-100" />
            </label>
            <SubmitButton className="rounded-lg bg-sky-500 px-4 py-2 text-sm font-medium text-slate-950" pendingLabel="Saving…">Save account</SubmitButton>
          </form>
          {params.error === 'account' && <p role="alert" className="mt-2 text-xs text-rose-300">Enter a numeric Instagram professional account ID.</p>}
          {params.error === 'owned' && <p role="alert" className="mt-2 text-xs text-rose-300">This Instagram account is already assigned to another brand.</p>}
          {params.error === 'access' && <p role="alert" className="mt-2 text-xs text-rose-300">Meta could not verify access to that account with the saved token.</p>}
        </details>
      )}

      {!accountId || !report || !snapshot ? (
        <EmptyState message={accountId ? 'Refresh this handle to load its figures.' : `No Instagram handle is connected for ${project.name}.`} />
      ) : <>
        <nav aria-label="Report" className="mb-4 flex flex-wrap gap-1">{(Object.keys(instagramViews) as InstagramView[]).map((key) =>
          <Link key={key} href={links.view(key)} aria-current={view === key ? 'page' : undefined} className={tab(view === key)}>{instagramViews[key]}</Link>)}</nav>
        {view === 'overview' && <InstagramOverview report={report} scope={scope} links={links} commentCount={comments?.all.items ?? null} tagged={tagged} />}
        {view === 'posts' && <>
          <InstagramPosts report={report} scope={scope} links={links} tones={comments?.byPost ?? null} sort={text('sort')} format={scope.format} />
          <Section className="mt-5" title="Public posts about the brand, by format" note="Posts by anyone that match the brand’s search, by week of publishing (IST). These are not the brand’s own posts.">
            <InstagramFormatTrend rows={publicFormats} weeks={period.weeks} />
          </Section>
        </>}
        {view === 'stories' && <InstagramStories report={report} scope={scope} />}
        {view === 'ads' && ads?.data && <Suspense fallback={null}><AdStock project={project} user={user} /></Suspense>}
        {view === 'ads' && (ads ? <InstagramAds {...ads} barViews={report.days.find(({ day }) => day === ads.day)?.metrics.viewsAds} projectId={project.id} brand={project.name} handle={accountId} links={links} sort={text('sort')} error={text('adError')}
          showAll={text('all') === '1'} choose={chooseInstagramAds} editable={editable} />
          : <EmptyState message="Only the brand’s owner or an admin can read its ads." />)}
        {view === 'audience' && <InstagramAudience report={report} scope={scope} />}
        {view === 'comments' && (comments ? <InstagramComments data={comments} scope={scope} links={links} posts={snapshot.posts} />
          : <EmptyState message="Only the brand’s owner or an admin can read its comments." />)}
        {view === 'tagged' && (tagged ? <InstagramTaggedPosts data={tagged} scope={scope} links={links} sort={text('sort')} />
          : <EmptyState message="Only the brand’s owner or an admin can read the posts that tag it." />)}
        <p className="mt-4 text-xs text-slate-400">Posts read {localTime.format(new Date(snapshot.checkedAt))} IST{report.insights && `, account figures ${localTime.format(new Date(report.insights.checkedAt))} IST`}.</p>
        {issues.length > 0 && <ul className="mt-2 space-y-1 text-sm text-amber-300">{issues.map((issue) => <li key={issue}>{issue}</li>)}</ul>}
      </>}
    </>
  );
}
