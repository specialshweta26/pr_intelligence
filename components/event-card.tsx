import Link from 'next/link';
import { MentionCard, fmtNum } from '@/components/ui';
import { one8LeadLabels } from '@/lib/one8-coverage';
import type { BrandEvent } from '@/lib/brand-events';
import { coverageProminence } from '@/lib/coverage-decision';
import type { Translated } from '@/lib/translate';
import { sourceLabel } from '@/lib/source-label';

const dateFormatter = (timeZone: string) => new Intl.DateTimeFormat('en', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone,
});
const publishedInIndia = dateFormatter('Asia/Kolkata');
const publishedInUtc = dateFormatter('UTC');
const leadColors = { kohli: 'bg-violet-400', brand: 'bg-sky-400', unclear: 'bg-slate-500' };
const leads = ['kohli', 'brand', 'unclear'] as const;

export function EventCard({ event, translations, campaignHref, indiaTime = false }: {
  event: BrandEvent; translations?: Map<number, Translated>; campaignHref?: string; indiaTime?: boolean;
}) {
  const total = event.items.length;
  const articles = event.sources.reduce((count, source) => count + source.articles, 0);
  const posts = total - articles;
  const formatPublished = event.one8 || indiaTime ? publishedInIndia : publishedInUtc;
  const first = formatPublished.format(event.firstPublished);
  const last = formatPublished.format(event.lastPublished);
  return (
    <article id={`event-${event.id}`} className="panel scroll-mt-6 px-4 py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-semibold text-slate-100">{event.title}</h3>
        {event.one8 && <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-xs font-medium text-slate-200">
          {event.lead ? one8LeadLabels[event.lead] : 'Related coverage only'}
        </span>}
      </div>
      <p className="mt-1 text-xs text-slate-400">
        {fmtNum(articles)} unique {articles === 1 ? 'article' : 'articles'} · {fmtNum(posts)} {posts === 1 ? 'post' : 'posts'} · Published {first === last ? last : `${first} to ${last}`}
      </p>
      {event.one8 && <div aria-hidden="true" className="my-3 flex h-1.5 overflow-hidden rounded-full bg-white/5">
        {leads.map((lead) => <span key={lead} className={leadColors[lead]} style={{ width: `${event.counts[lead] / total * 100}%` }} />)}
      </div>}
      {event.one8 && <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-300">
        {leads.map((lead) => (
          <span key={lead} className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className={`size-1.5 rounded-full ${leadColors[lead]}`} />
            {fmtNum(event.counts[lead])} {one8LeadLabels[lead]}
          </span>
        ))}
      </div>}
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <caption className="sr-only">Coverage and engagement by source for {event.title}</caption>
          <thead className="border-b border-white/10 text-slate-400">
            <tr>
              <th scope="col" className="py-1.5 pr-3 font-medium">Source</th>
              <th scope="col" className="py-1.5 pr-3 font-medium">Coverage</th>
              <th scope="col" className="py-1.5 pr-3 font-medium">Engagement</th>
              {event.one8 && <th scope="col" className="py-1.5 font-medium">Lead split</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5 text-slate-300">
            {event.sources.map(({ source, articles, posts, items, related, counts, interactions }) => (
              <tr key={source} className="align-top">
                <th scope="row" className="py-2 pr-3 font-medium">{sourceLabel(source)}</th>
                <td className="py-2 pr-3">
                  {articles > 0 && <div>{fmtNum(articles)} {articles === 1 ? 'article' : 'articles'}</div>}
                  {posts > 0 && <div>{fmtNum(posts)} {posts === 1 ? 'post' : 'posts'}</div>}
                  {related > 0 && <div className="text-slate-400">{fmtNum(related)} related</div>}
                </td>
                <td className="py-2 pr-3">
                  {interactions.measuredItems ? (
                    <>
                      {fmtNum((interactions.likes ?? 0) + (interactions.comments ?? 0) + (interactions.shares ?? 0))} interactions
                      <div className="text-slate-400">
                        {([['likes', 'likes / reactions'], ['comments', 'comments / replies'], ['shares', 'shares / reposts']] as const)
                          .flatMap(([key, label]) => {
                            const value = interactions[key];
                            return value === null ? [] : [`${fmtNum(value)} ${label}`];
                          }).join(' · ')}
                      </div>
                      {interactions.measuredItems < items && <div className="text-slate-400">Data for {fmtNum(interactions.measuredItems)} of {fmtNum(items)} items</div>}
                    </>
                  ) : interactions.views === null ? 'Unavailable' : null}
                  {interactions.views !== null && <div>{fmtNum(interactions.views)} views / impressions</div>}
                </td>
                {event.one8 && <td className="py-2">
                  <div>{fmtNum(counts.kohli)} Kohli-led</div>
                  <div>{fmtNum(counts.brand)} brand-led</div>
                  <div>{fmtNum(counts.unclear)} mixed or unclear</div>
                </td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {campaignHref && articles > 0 && <Link href={campaignHref} className="mt-3 inline-block text-xs font-medium text-sky-300 hover:underline">Confirm campaign coverage</Link>}
      <details className="mt-3 border-t border-white/10 pt-2">
        <summary className="cursor-pointer text-xs font-medium text-sky-300">View source coverage</summary>
        <div className="mt-2 flex flex-col gap-2">
          {event.items.map(({ mention, lead, related, review, owned }) => (
            <div key={mention.id}>
              {event.one8 && <p className="mb-1 text-xs text-slate-400">{one8LeadLabels[lead]}{related && ' · Related product mention'}</p>}
              {owned && <p className="mb-1 text-xs text-slate-400">Owned Instagram post</p>}
              <MentionCard m={mention} translated={translations?.get(mention.id)} />
              {mention.kind === 'article' && <div className="mt-1 flex gap-3 text-xs text-slate-400">
                <Link href={`/media/review?article=${mention.id}`} className="text-sky-300 hover:underline">Review article</Link>
                {review?.priority ? <span>Priority</span> : null}
                {review?.prominence && <span>{coverageProminence[review.prominence]}</span>}
              </div>}
            </div>
          ))}
        </div>
      </details>
    </article>
  );
}
