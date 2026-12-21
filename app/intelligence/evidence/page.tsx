import Link from 'next/link';
import { EmptyState, PageHeader } from '@/components/ui';
import { IntelligenceFilters } from '@/components/intelligence-filters';
import { resolveIntelligenceContext } from '@/lib/intelligence-context';
import { getIntelligenceEvidence, intelligenceEvidenceOptions, intelligenceFacets, intelligenceMetrics } from '@/lib/intelligence-query';
import { intelligenceHref, intelligenceKinds, type IntelligenceParams } from '@/lib/intelligence-scope';
import { getOwnedInstagramSnapshot } from '@/lib/owned-instagram';
import { cleanHeadline, externalUrl } from '@/lib/headline';
import { countryName } from '@/lib/country-codes';
import { sourceLabel } from '@/lib/source-label';
import { getCurrentUser, isAdmin } from '@/lib/auth';
import { marketBases, marketLabel, type MarketBasis } from '@/lib/markets';
import { correctMarket } from './actions';

export const metadata = { title: 'Evidence explorer' };
const dateFormat = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
const integer = new Intl.NumberFormat('en-IN');
const metricValue = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 });

const audienceChannels: Record<string, string> = { comment: 'Comment', reply: 'Reply', dm: 'Direct message', mention: '@mention', tag: 'Tagged post' };

const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** Aggregators send the headline again as the summary. */
const repeats = (headline: string, preview: string) => plain(preview).startsWith(plain(headline)) && plain(preview).length < plain(headline).length + 40;

export default async function IntelligenceEvidencePage({ searchParams }: { searchParams: Promise<IntelligenceParams> }) {
  const params = await searchParams;
  const context = await resolveIntelligenceContext(params);
  if (!context) return <EmptyState message="This brand workspace is unavailable. Select a brand you can access." />;
  const { scope, project } = context;
  const user = await getCurrentUser();
  const mayCorrect = Boolean(user && (isAdmin(user) || project.ownerId === user.id)) && process.env.DEMO_MODE !== '1';
  const options = intelligenceEvidenceOptions(params);
  const [data, facets, instagram] = await Promise.all([
    getIntelligenceEvidence(context, options), intelligenceFacets(context),
    Promise.all(context.instagramAccounts.map((account) => getOwnedInstagramSnapshot(project.id, account))),
  ]);
  const parentPosts = new Map(instagram.flatMap((snapshot) => snapshot?.posts.map((post) => [post.id, post.url] as const) ?? []));
  const overrides = { metric: options.metric, point: options.bucket, evidenceFrom: options.evidenceFrom, evidenceTo: options.evidenceTo };
  const links = (changes: Record<string, string | number | undefined>) => intelligenceHref('/intelligence/evidence', scope, { ...overrides, ...changes });
  const metric = options.metric && intelligenceMetrics[options.metric];
  return <>
    <PageHeader title="Evidence explorer" subtitle={project.name} />
    <IntelligenceFilters scope={scope} accounts={context.accounts} facets={facets} evidence selection={options} />
    <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
      <div>
        <h2 className="font-semibold">{integer.format(data.total)} matching evidence items</h2>
        <p className="mt-1 text-xs text-slate-400">{data.range.from} to {data.range.to} IST
          {(options.evidenceFrom || options.evidenceTo) && ' · Limited to the linked evidence window'}
          {metric && <> · {metric.label} {data.value == null ? '—' : metricValue.format(data.value)}</>}
        </p>
      </div>
      {data.total > 0 && <a href={intelligenceHref('/api/intelligence/evidence', scope, overrides)} className="text-sm text-sky-300 hover:underline">Export up to 5,000 rows as CSV</a>}
    </div>
    {!data.rows.length ? <EmptyState message="No evidence matches this selection." /> : (
      <div className="panel overflow-x-auto">
        <table className="w-full min-w-[780px] text-left text-sm">
          <thead className="border-b border-white/10 text-xs text-slate-400"><tr>
            <th scope="col" className="p-3">Evidence</th><th scope="col" className="p-3">Source</th>
            <th scope="col" className="p-3">Date (IST)</th><th scope="col" className="p-3">Classification</th>
          </tr></thead>
          <tbody className="divide-y divide-white/5">{data.rows.map((row) => {
            const spoken = row.kind === 'audience' ? row.preview : null;
            const url = externalUrl(row.url ?? (row.parent_media_id ? parentPosts.get(row.parent_media_id) : undefined));
            const headline = (row.title && cleanHeadline(row.title, row.community)) || (row.kind === 'audience' ? `Instagram ${row.channel === 'dm' ? 'direct message' : row.channel === 'tag' ? 'tagged post' : row.channel}` : row.preview?.slice(0, 95) || 'Collected content');
            return <tr key={`${row.kind}:${row.item_id}`} className="align-top">
              <th scope="row" className="min-w-64 p-3 font-medium">
                {spoken ? <p className="max-w-lg whitespace-pre-line break-words">{spoken}</p> : url && row.kind !== 'audience' ? <a className="text-sky-300 hover:underline" href={url} target="_blank" rel="noreferrer">{headline}</a> : headline}
                {spoken || row.preview && repeats(headline, row.preview) ? null : row.preview ? <p className="mt-1 max-w-lg text-xs font-normal leading-relaxed text-slate-400">{row.preview}</p>
                  : row.kind === 'audience' && <p className="mt-1 text-xs font-normal text-slate-400">{row.channel === 'dm' ? 'Direct messages are private, so Agilitas Brand Intelligence does not save their text.' : row.channel === 'tag' ? 'This post has no caption.' : 'The text of this older item was not saved.'}</p>}
                {Number(row.repeats) > 0 && <p className="mt-1 text-xs font-normal text-amber-200">The same person left this comment on {Number(row.repeats)} other post{Number(row.repeats) === 1 ? '' : 's'}: counted once.</p>}
                {url && <a className="mt-1 inline-block text-xs font-normal text-sky-300 hover:underline" href={url} target="_blank" rel="noreferrer">{row.channel === 'tag' ? 'Open tagged post' : row.kind === 'audience' ? 'Open parent post' : 'Open source'} ↗</a>}
                {row.interactions != null && <p className="mt-1 text-xs font-normal text-slate-400">{integer.format(row.interactions)} reported interactions</p>}
              </th>
              <td className="p-3 text-xs text-slate-400">
                <Link href={links({ source: row.platform })} className="text-sm text-sky-300 hover:underline">{sourceLabel(row.platform)}</Link>
                <p>{row.kind === 'audience' ? audienceChannels[row.channel ?? ''] ?? intelligenceKinds.audience : intelligenceKinds[row.kind]}</p>
                {row.author && <p>{row.author}</p>}
                {row.country && <Link href={links({ country: row.country })} className="hover:text-sky-300">{countryName(row.country)}</Link>}
                <p className="mt-1"><Link href={links({ market: row.market, basis: undefined })} className="text-slate-300 hover:text-sky-300">{marketLabel(row.market)}</Link>
                  {row.basis && <span> · {marketBases[row.basis as MarketBasis]}</span>}</p>
                {mayCorrect && row.mention_id && <form action={correctMarket}>
                  <input type="hidden" name="mention" value={row.mention_id} />
                  {row.basis === 'manual' ? <button name="market" value="" className="text-sky-300 hover:underline">Undo correction</button> : <>
                    {row.market !== 'in' && <button name="market" value="in" className="mr-2 text-sky-300 hover:underline">Mark as India</button>}
                    {(row.market === 'in' || row.market === 'unknown') && <button name="market" value="other" className="text-sky-300 hover:underline">Not India</button>}
                  </>}
                </form>}
              </td>
              <td className="whitespace-nowrap p-3 text-xs text-slate-300">
                <p>{dateFormat.format(new Date(row.published_at))}</p>
                {row.collected_at && <p className="mt-1 text-slate-400">Collected {dateFormat.format(new Date(row.collected_at))}</p>}
              </td>
              <td className="min-w-36 p-3 text-xs">
                {row.sentiment === 'withheld' ? <span className="text-slate-400">Needs YouTube’s approval</span> : <Link href={links({ sentiment: row.sentiment })} className="capitalize text-sky-300 hover:underline">{row.sentiment}</Link>}
                {row.polarity != null && <p className="mt-1 text-slate-400">Polarity {metricValue.format(row.polarity)}</p>}
                {row.topics?.length > 0 && <div className="mt-2 flex flex-wrap gap-1">
                  {row.topics.map((topic, index) => <Link key={`${topic}:${index}`} href={links({ topic })} className="rounded bg-white/5 px-2 py-1 text-slate-300 hover:text-sky-300">{topic}</Link>)}
                </div>}
              </td>
            </tr>;
          })}</tbody>
        </table>
      </div>
    )}
    {data.total > data.pageSize && <nav aria-label="Evidence pages" className="mt-4 flex items-center justify-center gap-4 text-sm text-slate-400">
      {options.page > 1 && <Link href={links({ page: options.page - 1 })} className="text-sky-300">Previous</Link>}
      <span>Page {options.page} of {Math.ceil(data.total / data.pageSize)}</span>
      {options.page * data.pageSize < data.total && <Link href={links({ page: options.page + 1 })} className="text-sky-300">Next</Link>}
    </nav>}
  </>;
}
