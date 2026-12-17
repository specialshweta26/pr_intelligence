import Link from 'next/link';
import { getCurrentProject } from '@/lib/data';
import { getCurrentUser, isAdmin } from '@/lib/auth';
import { getAgilitasScope } from '@/lib/agilitas-scope-server';
import { intelligenceScope } from '@/lib/intelligence-scope';
import { agilitasParams } from '@/lib/agilitas-scope';
import { agilitasEvidenceHref } from '@/lib/agilitas-evidence';
import { socialAccountDashboard, summarizeAccountPosts } from '@/lib/social-accounts';
import { socialPlatforms } from '@/lib/social-account-platforms';
import { EmptyState, PageHeader } from '@/components/ui';
import { SubmitButton } from '@/components/submit-button';
import { addSocialAccount, refreshSocialAccount } from './actions';

export const metadata = { title: 'Social Accounts' };

const field = 'rounded-md border border-white/10 bg-[var(--panel-2)] px-3 py-2 text-sm text-slate-200';
const submit = 'rounded-md bg-sky-500 px-3 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50';
const link = 'text-sky-300 hover:underline';
const number = new Intl.NumberFormat('en-IN');
const dateLabel = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium' });
const fmt = (value: number | null | undefined) => value == null ? '—' : number.format(value);
const headers = ['Posts', 'Likes / reactions', 'Comments / replies', 'Shares / reposts', 'Views', 'Post reach'] as const;
const statusText: Record<string, string> = {
  saved: 'Account saved. Refresh it to pull posts and metrics.',
  refreshed: 'Account refreshed.',
  'refresh-failed': 'The refresh did not complete. See the account status for details.',
  'could-not-save': 'Agilitas Brand Intelligence could not save the account. For Instagram, verify that the token can read this professional account.',
  'instagram-token': 'Add a Meta access token for this Instagram account.',
  'already-assigned': 'This Instagram account already belongs to another brand.',
  unavailable: 'Agilitas Brand Intelligence could not complete this refresh.',
  invalid: 'Check the platform, account identifier and token.',
};

function Totals({ totals }: { totals: ReturnType<typeof summarizeAccountPosts> }) {
  return <>{[totals.posts, totals.likes, totals.comments, totals.shares, totals.views, totals.reach].map((value, index) =>
    <td key={headers[index]} className="px-3 py-2 text-right tabular-nums">{fmt(value)}</td>)}</>;
}

function MetricsHeader() {
  return <>{headers.map((title) => <th key={title} scope="col" className="px-3 py-2 text-right">{title}</th>)}</>;
}

function postHref(value?: string) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : undefined;
  } catch { return undefined; }
}

export default async function SocialAccountsPage({ searchParams }: { searchParams: Promise<{ handle?: string; status?: string }> }) {
  const [project, user, global, params] = await Promise.all([getCurrentProject(), getCurrentUser(), getAgilitasScope(), searchParams]);
  if (!project) return <EmptyState message="Select a brand to manage its social accounts." />;
  const scope = { ...global ?? intelligenceScope({}), brand: project.id };
  const query = agilitasParams(scope).toString();
  const editable = user && (isAdmin(user) || user.id === project.ownerId) && process.env.DEMO_MODE !== '1';
  const { accounts, allCount } = await socialAccountDashboard(project, scope);
  const platformRows = Object.entries(socialPlatforms).flatMap(([platform, name]) => {
    const rows = accounts.filter((account) => account.platform === platform);
    return rows.length ? [{ platform, name, rows, totals: summarizeAccountPosts([...new Map(rows.flatMap(({ posts }) => posts.map((post) => [post.id, post] as const))).values()]) }] : [];
  });
  const selected = accounts.find(({ key }) => key === params.handle);
  const handleHref = (handle: string) => `${agilitasEvidenceHref(project.id, scope, { handle }, '/social-accounts')}#account-detail`;
  const status = params.status && Object.hasOwn(statusText, params.status) ? statusText[params.status] : undefined;
  const weeks = new Map<string, NonNullable<typeof selected>['posts']>();
  for (const post of selected?.posts ?? []) {
    const day = new Date(Date.parse(post.date) + 330 * 60_000);
    day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7);
    const week = day.toISOString().slice(0, 10);
    const items = weeks.get(week) ?? [];
    items.push(post);
    weeks.set(week, items);
  }

  return <>
    <PageHeader title="Social Accounts" subtitle={project.name} />
    <div className="mb-4 flex flex-wrap items-center gap-4 text-sm">
      <a href="#accounts" className={link}>Account breakdown</a>
      {editable && <a href="#add-account" className={link}>Add or update an account</a>}
      <Link href={agilitasEvidenceHref(project.id, scope, {}, '/insights/owned')} className={link}>Owned vs Earned</Link>
    </div>

    <section className="panel mb-5 p-4" aria-labelledby="platform-breakdown">
      <h2 id="platform-breakdown" className="mb-2 font-semibold">Performance by platform</h2>
      <p className="mb-3 text-xs text-slate-400">Posts published from {scope.start} through {scope.end} IST. Engagement uses the latest counters captured for those posts. Post reach adds the available per-post counts and can include the same viewer more than once. A dash means the API supplied no count.</p>
      {platformRows.length ? <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-white/10 text-xs text-slate-400"><tr>
            <th scope="col" className="px-3 py-2">Platform</th>
            <th scope="col" className="px-3 py-2 text-right">Accounts</th><MetricsHeader />
          </tr></thead>
          <tbody>{platformRows.map(({ platform, name, rows, totals }) => <tr key={platform} className="border-b border-white/5">
            <th scope="row" className="px-3 py-2 font-medium"><Link className={link}
              href={`${agilitasEvidenceHref(project.id, scope, { source: platform }, '/social-accounts')}#accounts`}>{name}</Link></th>
            <td className="px-3 py-2 text-right tabular-nums">{fmt(rows.length)}</td><Totals totals={totals} />
          </tr>)}</tbody>
        </table>
      </div> : <p className="text-sm text-slate-400">{allCount ? 'No accounts match the selected source.' : 'Add a social account to see its performance.'}</p>}
      {scope.source && <Link className={`mt-3 inline-block text-sm ${link}`}
        href={agilitasEvidenceHref(project.id, scope, { source: '' }, '/social-accounts')}>Show all platforms</Link>}
    </section>

    <section id="accounts" className="panel mb-5 scroll-mt-4 p-4" aria-labelledby="handle-breakdown">
      <h2 id="handle-breakdown" className="mb-2 font-semibold">Performance by handle</h2>
      {status && <p role="status" className="mb-3 text-sm text-sky-200">{status}</p>}
      {accounts.length ? <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-white/10 text-xs text-slate-400"><tr>
            <th scope="col" className="px-3 py-2">Account</th><MetricsHeader />
            <th scope="col" className="px-3 py-2 text-right">Followers</th>
            <th scope="col" className="px-3 py-2">Collection</th>
          </tr></thead>
          <tbody>{accounts.map((account) => <tr key={account.key} className="border-b border-white/5">
            <th scope="row" className="px-3 py-2 font-medium">
              <Link href={handleHref(account.key)} aria-current={params.handle === account.key ? 'page' : undefined} className={link}>{account.label}</Link>
              <span className="block text-xs font-normal text-slate-400">{socialPlatforms[account.platform]} · {account.identifier}</span>
            </th>
            <Totals totals={account.totals} />
            <td className="px-3 py-2 text-right tabular-nums">{fmt(account.followers)}</td>
            <td className="px-3 py-2 text-xs text-slate-400">
              {account.refreshedAt ? `Last synced ${dateLabel.format(new Date(account.refreshedAt))}` : account.credentialSet ? 'Ready to refresh' : 'Token needed'}
              {account.issue && <p className="mt-1 max-w-60 text-amber-300">{account.issue}</p>}
              {editable && account.credentialSet && <form action={refreshSocialAccount} className="mt-1">
                <input type="hidden" name="projectId" value={project.id} /><input type="hidden" name="scope" value={query} />
                <input type="hidden" name="platform" value={account.platform} /><input type="hidden" name="identifier" value={account.identifier} />
                <SubmitButton pendingLabel="Refreshing…" className={link}>Refresh<span className="sr-only"> {account.label}</span></SubmitButton>
              </form>}
            </td>
          </tr>)}</tbody>
        </table>
      </div> : <p className="text-sm text-slate-400">There are no handles in this view.</p>}
    </section>

    {selected && <section id="account-detail" className="panel mb-5 scroll-mt-4 p-4" aria-labelledby="account-detail-heading">
      <h2 id="account-detail-heading" className="font-semibold">{selected.label} · {socialPlatforms[selected.platform]}</h2>
      {selected.platform === 'instagram' && <div className="my-2 flex flex-wrap gap-4 text-sm">
        <Link className={link} href={agilitasEvidenceHref(project.id, scope, { account: selected.identifier }, '/insights/instagram')}>Instagram performance</Link>
        <Link className={link} href={agilitasEvidenceHref(project.id, scope, { account: selected.identifier }, '/insights/instagram/audience')}>Audience conversations</Link>
      </div>}
      <p className="mb-3 text-xs text-slate-400">{fmt(selected.totals.measured)} of {fmt(selected.totals.posts)} posts have at least one engagement count. Follower counts reflect a profile snapshot.</p>
      {weeks.size > 0 && <div className="mb-4 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-white/10 text-xs text-slate-400"><tr><th scope="col" className="px-3 py-2">Week of (IST)</th><MetricsHeader /></tr></thead>
          <tbody>{[...weeks].map(([week, posts]) => <tr key={week} className="border-b border-white/5">
            <th scope="row" className="px-3 py-2 font-normal">{week}</th><Totals totals={summarizeAccountPosts(posts)} />
          </tr>)}</tbody>
        </table>
      </div>}
      <h3 className="mb-2 text-sm font-medium">Post evidence</h3>
      {selected.posts.length ? <ul className="divide-y divide-white/5">
        {selected.posts.slice(0, 50).map((post) => {
          const href = postHref(post.url);
          const title = post.title || 'Post';
          return <li key={post.id} className="py-2 text-sm">
            {href ? <a href={href} target="_blank" rel="noreferrer" className={link}>{title}</a> : <span>{title}</span>}
            <p className="mt-1 text-xs text-slate-400">{dateLabel.format(new Date(post.date))} · {fmt(post.likes)} likes / reactions · {fmt(post.comments)} comments / replies · {fmt(post.shares)} shares / reposts · {fmt(post.views)} views</p>
          </li>;
        })}
      </ul> : <p className="text-sm text-slate-400">No collected posts fall in the selected dates.</p>}
      {selected.posts.length > 50 && <p className="mt-2 text-xs text-slate-400">Showing the 50 newest posts in this period.</p>}
    </section>}

    {editable && <section id="add-account" className="panel scroll-mt-4 p-4" aria-labelledby="add-account-heading">
      <h2 id="add-account-heading" className="mb-2 font-semibold">Add or update an account</h2>
      <p className="mb-3 text-xs text-slate-400">Use a professional account ID for Instagram, Page ID for Facebook, company organization ID for LinkedIn, or @handle for X. Enter the same identifier to update its token. Use a Meta token for Instagram or Facebook, a Community Management token for LinkedIn, or an X bearer token with timeline access.</p>
      <form action={addSocialAccount} className="grid gap-3 sm:grid-cols-2">
        <input type="hidden" name="projectId" value={project.id} /><input type="hidden" name="scope" value={query} />
        <label className="grid gap-1 text-xs text-slate-400">Platform
          <select name="platform" className={field} defaultValue={scope.source && Object.hasOwn(socialPlatforms, scope.source) ? scope.source : 'instagram'}>
            {Object.entries(socialPlatforms).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-xs text-slate-400">Account identifier<input name="identifier" required maxLength={55} className={field} /></label>
        <label className="grid gap-1 text-xs text-slate-400">Display name for Facebook, LinkedIn or X (optional)<input name="label" maxLength={100} className={field} /></label>
        <label className="grid gap-1 text-xs text-slate-400">Account access token (optional if already saved)<input name="token" type="password" autoComplete="new-password" maxLength={4096} className={field} /></label>
        {isAdmin(user) && <label className="flex items-center gap-2 text-xs text-slate-400 sm:col-span-2">
          <input type="checkbox" name="shared" /> Use the platform token saved in Settings if no account token is entered
        </label>}
        <SubmitButton pendingLabel="Saving…" className={`w-fit ${submit}`}>Save account</SubmitButton>
      </form>
    </section>}
  </>;
}
