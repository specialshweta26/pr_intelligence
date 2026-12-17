import { agilitasEvidenceHref } from '@/lib/agilitas-evidence';
import { getAgilitasScope } from '@/lib/agilitas-scope-server';
import { agilitasDayCount } from '@/lib/agilitas-scope';
import Link from 'next/link';
import { getCurrentProject } from '@/lib/data';
import { getCurrentUser, isAdmin } from '@/lib/auth';
import { getOwnedInstagramSnapshot, ownedInstagramConnection } from '@/lib/owned-instagram';
import { getInstagramAudienceRefresh } from '@/lib/instagram-audience';
import { audienceFormats, getInstagramAudienceReport } from '@/lib/instagram-audience-report';
import { audienceSentiments } from '@/lib/instagram-audience-topics';
import { instagramFormatLabels } from '@/lib/instagram-formats';
import { Count } from '@/components/insight-kit';
import { EmptyState, PageHeader } from '@/components/ui';
import { GenerateRefresh } from '@/components/generate-refresh';

export const metadata = { title: 'Instagram audience conversations' };
const sourceNames = { comment: 'Comments', reply: 'Replies', dm: 'Direct messages', mention: '@mentions', tag: 'Tagged posts' };
const sentimentNames = { positive: 'Positive', negative: 'Negative', neutral: 'Neutral', mixed: 'Mixed', unclassified: 'Unclassified' };
const sentimentColors = { positive: 'bg-emerald-400', negative: 'bg-rose-400', neutral: 'bg-sky-400', mixed: 'bg-amber-400', unclassified: 'bg-slate-500' };
const periods = [30, 60, 90];
const date = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
const number = new Intl.NumberFormat('en-IN');
const share = (count: number, total: number) => total ? `${(100 * count / total).toFixed(1)}%` : '—';

export default async function InstagramAudiencePage({ searchParams }: { searchParams: Promise<{ days?: string; account?: string }> }) {
  const [project, user, params] = await Promise.all([getCurrentProject(), getCurrentUser(), searchParams]);
  if (!project || !user || (!isAdmin(user) && project.ownerId !== user.id) || process.env.DEMO_MODE === '1') {
    return <EmptyState message="Instagram audience analytics are available to project owners and admins." />;
  }
  const connection = await ownedInstagramConnection(project, params.account);
  const global = await getAgilitasScope();
  if (global?.source && global.source !== 'instagram') {
    return <EmptyState message="This report covers Instagram. Choose Instagram or All sources in the filters to view it." />;
  }
  const lastSelectedDay = global ? new Date(Date.parse(global.to) - 1) : undefined;
  const requested = Number(params.days);
  const days = global ? agilitasDayCount(global) : periods.includes(requested) ? requested : 90;
  const accountHref = (accountId: string | null, path = '/insights/instagram/audience') =>
    global ? agilitasEvidenceHref(project.id, global, { account: accountId ?? undefined }, path)
      : `${path}?${new URLSearchParams({ days: String(days), ...(accountId ? { account: accountId } : {}) })}`;
  const [report, refresh, snapshot] = connection.accountId ? await Promise.all([
    getInstagramAudienceReport(project.id, connection.accountId, days, lastSelectedDay),
    getInstagramAudienceRefresh(project.id, connection.accountId),
    getOwnedInstagramSnapshot(project.id, connection.accountId),
  ]) : [null, null, null];
  const evidence = (filters: Record<string, string> = {}) => agilitasEvidenceHref(project.id, global, {
    period: global ? undefined : `${days}d`, kind: 'audience', account: connection.accountId ?? undefined, market: 'all', ...filters,
  });
  const webhookConfigured = Boolean(process.env.INSTAGRAM_WEBHOOK_VERIFY_TOKEN && process.env.META_APP_SECRET);
  const maxWeek = Math.max(1, ...(report?.byWeek ?? []).map((row) => audienceSentiments.reduce((total, value) => total + row[value], 0)));
  return (
    <>
      <PageHeader title="Instagram audience conversations" subtitle={`${project.name}${snapshot?.username ? ` · @${snapshot.username}` : ''}`} />
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <Link href={accountHref(connection.accountId, '/insights/instagram')} className="text-sm text-sky-300 hover:underline">Instagram performance and account settings</Link>
        <Link href={evidence()}
          className="text-sm text-sky-300 hover:underline">Audience evidence explorer</Link>
        {connection.accountId && connection.hasToken && <GenerateRefresh endpoint={global
            ? agilitasEvidenceHref(project.id, global, { account: connection.accountId }, '/api/insights/instagram/audience')
            : `/api/insights/instagram/audience?account=${connection.accountId}`}
          label="Refresh selected account’s conversations" busyLabel="Reading Instagram conversations…" />}
      </div>
      {connection.accounts.length > 0 && <nav aria-label="Owned Instagram accounts" className="mb-3 flex flex-wrap gap-2 text-sm">
        {connection.accounts.map(({ accountId, username }) => <Link key={accountId} href={accountHref(accountId)}
          aria-current={accountId === connection.accountId ? 'page' : undefined}
          className={`rounded-md px-3 py-1.5 ${accountId === connection.accountId ? 'bg-sky-500/20 text-sky-200' : 'bg-white/5 text-slate-300'}`}>
          {username ? `@${username}` : accountId}
        </Link>)}
      </nav>}
      {!report ? <EmptyState message="Connect an owned Instagram account in Instagram performance to see this report." /> : (
        <div className="space-y-5">
          {!global && <nav aria-label="Conversation period" className="flex items-center gap-2 text-sm">
            {periods.map((value) => <Link key={value} href={`?days=${value}&account=${connection.accountId}`} aria-current={days === value ? 'page' : undefined}
              className={`rounded-md px-3 py-1.5 ${days === value ? 'bg-sky-500/20 text-sky-200' : 'bg-white/5 text-slate-300'}`}>{value} days</Link>)}
          </nav>}
          <section className="panel p-4">
            <h2 className="font-semibold">Conversation sources</h2>
            <p className="mt-1 text-xs text-slate-400">{refresh
              ? `Last checked ${date.format(new Date(refresh.at))} IST. Comments checked on ${refresh.checkedPosts} owned posts.`
              : 'Not checked yet. Agilitas Brand Intelligence’s Refresh now reads comments, replies, DMs and tagged posts, or use the button above for this account only.'}</p>
            <ul className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
              {report.sources.map(({ source, count }) => {
                const check = refresh?.sources[source];
                return <li key={source} className="rounded-md border border-white/10 p-3 text-xs">
                  <p className="text-slate-400">{sourceNames[source]}</p>
                  <p className="mt-1 text-lg font-semibold tabular-nums">{number.format(count)}</p>
                  {source === 'mention' ? <p className="text-slate-400">{webhookConfigured ? 'Collected when Meta delivers a webhook.' : 'Requires a Meta webhook subscription.'}</p>
                    : check && <p className={check.issue ? 'text-amber-300' : 'text-slate-400'}>
                      {check.issue ?? (check.partial ? 'Partial coverage in last check.' : 'Checked in last refresh.')}
                    </p>}
                </li>;
              })}
            </ul>
            <p className="mt-3 text-xs text-slate-400">Counts represent audience text items. A tagged post that also mentions the handle can appear under both sources and counts once in sentiment and topics.</p>
          </section>
          <p className="text-sm text-slate-300">Select any sentiment or topic figure below to read the comments behind it.</p>
          <section className="panel p-4">
            <h2 className="font-semibold">Weekly sentiment</h2>
            <p className="mb-3 mt-1 text-xs text-slate-400">Grouped by the date the audience wrote the item (IST). Agilitas Brand Intelligence classifies text locally using English topic and sentiment rules. Mixed and unclassified items stay visible.</p>
            {!report.total ? <p className="text-sm text-slate-400">No conversation text is available in this period.</p> : (
              <div className="overflow-x-auto"><table className="w-full text-left text-xs tabular-nums">
                <thead className="border-b border-white/10 text-slate-400"><tr>
                  <th scope="col" className="p-2">Week of</th><th scope="col" className="min-w-36 p-2">Volume</th>
                  {audienceSentiments.map((key) => <th key={key} scope="col" className="p-2">{sentimentNames[key]}</th>)}
                </tr></thead>
                <tbody>{report.byWeek.map((row) => <tr key={row.week} className="border-b border-white/5">
                  <th scope="row" className="whitespace-nowrap p-2 font-normal">{row.week}</th>
                  <td className="p-2"><div className="flex h-2 overflow-hidden rounded bg-slate-800" aria-hidden="true">
                    {audienceSentiments.map((key) => <span key={key} style={{ width: `${100 * row[key] / maxWeek}%` }} className={sentimentColors[key]} />)}
                  </div></td>
                  {audienceSentiments.map((key) => <td key={key} className="p-2"><Count value={row[key]} href={evidence({ sentiment: key, bucket: 'week', point: row.week })} label={`${key} items in the week of ${row.week}`} /></td>)}
                </tr>)}</tbody>
              </table></div>
            )}
          </section>
          <section className="panel p-4">
            <h2 className="font-semibold">Compare media formats</h2>
            <p className="mb-3 mt-1 text-xs text-slate-400">Shares use each format’s own conversation count.
              {report.outsideComparison > 0 && ` ${number.format(report.outsideComparison)} items are outside this comparison because they lack a link to an owned Image, Reel, or Carousel.`}</p>
            <div className="overflow-x-auto"><table className="w-full text-left text-xs tabular-nums">
              <thead className="border-b border-white/10 text-slate-400"><tr><th scope="col" className="p-2">Audience items</th>
                {audienceFormats.map((key) => <th key={key} scope="col" className="p-2">{instagramFormatLabels[key]}</th>)}
              </tr></thead>
              <tbody>
                <tr className="border-b border-white/10"><th scope="row" className="p-2">Total conversations</th>
                  {audienceFormats.map((key) => <td key={key} className="p-2 font-semibold"><Count value={report.formats[key].total} href={evidence({ format: key })} label={`${instagramFormatLabels[key]} conversations`} /></td>)}
                </tr>
                {audienceSentiments.map((sentiment) => <tr key={sentiment} className="border-b border-white/5">
                  <th scope="row" className="p-2 font-normal">{sentimentNames[sentiment]}</th>
                  {audienceFormats.map((key) => <td key={key} className="whitespace-nowrap p-2">
                    <Count value={report.formats[key][sentiment]} href={evidence({ format: key, sentiment })} label={`${sentiment} ${instagramFormatLabels[key]} conversations`} /> · {share(report.formats[key][sentiment], report.formats[key].total)}
                  </td>)}
                </tr>)}
              </tbody>
            </table></div>
          </section>
          {(['positive', 'negative'] as const).map((tone) => <section key={tone} className="panel p-4">
            <h2 className="mb-2 font-semibold">Top {tone} topics</h2>
            {report[tone].length ? <div className="overflow-x-auto"><table className="w-full text-left text-xs tabular-nums">
              <thead className="border-b border-white/10 text-slate-400"><tr><th scope="col" className="p-2">Topic</th><th scope="col" className="p-2">All sources</th>
                {audienceFormats.map((key) => <th key={key} scope="col" className="p-2">{instagramFormatLabels[key]}</th>)}
              </tr></thead>
              <tbody>{report[tone].map((topic) => <tr key={topic.topic} className="border-b border-white/5">
                <th scope="row" className="p-2 font-medium"><Link
                  href={evidence({ topic: topic.topic, aspect: tone })}
                  className="text-sky-300 hover:underline">{topic.topic}</Link></th><td className="p-2"><Count value={topic.total} href={evidence({ topic: topic.topic, aspect: tone })} label={`${tone} conversations about ${topic.topic}`} /></td>
                {audienceFormats.map((key) => <td key={key} className="whitespace-nowrap p-2">
                  {topic.formats[key] ? <Link href={evidence({ topic: topic.topic, aspect: tone, format: key })}
                    aria-label={`View ${topic.formats[key]} ${tone} ${topic.topic} conversations on ${instagramFormatLabels[key]}`}
                    className="text-sky-300 hover:underline">{number.format(topic.formats[key])}</Link> : '0'}
                    {' · '}{share(topic.formats[key], report.formats[key].total)}
                </td>)}
              </tr>)}</tbody>
            </table></div> : <p className="text-sm text-slate-400">No {tone} topics were identified in this period.</p>}
          </section>)}
          <details className="panel p-4 text-xs text-slate-400">
            <summary className="cursor-pointer text-sm font-medium text-slate-200">Meta connection details</summary>
            <p className="mt-2">Comments and replies require Instagram comment access. For DMs, use a messaging-enabled Facebook Page linked to this account. If Meta does not return its Page token, configure a fallback with <code>INSTAGRAM_PAGE_ACCESS_TOKEN</code> on the server.</p>
            <p className="mt-2">For @mentions, register <code>/api/webhooks/instagram</code> on the public HTTPS app URL in Meta, subscribe to <code>mentions</code>, and set the server variables <code>META_APP_SECRET</code> and <code>INSTAGRAM_WEBHOOK_VERIFY_TOKEN</code>.</p>
            <p className="mt-2">The report covers collected audience interactions. Instagram interactions can come from people who do not follow the account.</p>
          </details>
        </div>
      )}
    </>
  );
}
