import Link from 'next/link';
import { getCurrentProject } from '@/lib/data';
import { getAgilitasScope } from '@/lib/agilitas-scope-server';
import { intelligenceScope, positiveId } from '@/lib/intelligence-scope';
import { agilitasEvidenceHref } from '@/lib/agilitas-evidence';
import { articleMarkets, marketCoverage, marketPublication, type ArticleMarket } from '@/lib/market-coverage';
import { sourceLabel } from '@/lib/source-label';
import { webUrl } from '@/lib/media-relations';
import { EventCard } from '@/components/event-card';
import { EmptyState, fmtNum, PageHeader } from '@/components/ui';

export const metadata = { title: 'Market Coverage' };

const link = 'text-sky-300 hover:underline';
const date = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' });
const coverageLabel = { brand: 'Hoka', joint: 'Hoka + Agilitas', partner: 'Agilitas' } as const;
const number = (value: number | null) => value === null ? '—' : fmtNum(value);

export default async function MarketCoveragePage({ searchParams }: {
  searchParams: Promise<{ market?: string; articles?: string; events?: string }>;
}) {
  const [project, global, params] = await Promise.all([getCurrentProject(), getAgilitasScope(), searchParams]);
  if (!project) return <EmptyState message="Select a brand to view market coverage." />;
  const scope = { ...(global ?? intelligenceScope({ period: '90d' })), brand: project.id };
  const selected = params.market && Object.hasOwn(articleMarkets, params.market) ? params.market as ArticleMarket : 'india';
  const report = await marketCoverage(project, scope);
  const articles = report.articles.filter(({ market }) => market === selected);
  const articlePage = Math.min(positiveId(params.articles) ?? 1, Math.max(1, Math.ceil(articles.length / 30)));
  const eventPage = Math.min(positiveId(params.events) ?? 1, Math.max(1, Math.ceil(report.events.length / 12)));
  const pageHref = (extra: Record<string, string | number>, section: string) =>
    `${agilitasEvidenceHref(project.id, scope, { market: selected, articles: articlePage, events: eventPage, ...extra }, '/media/markets')}#${section}`;

  return <>
    <PageHeader title="Market Coverage" subtitle={`${project.name} · ${scope.start} to ${scope.end} IST`} />
    <div className="mb-4 flex flex-wrap gap-4 text-sm">
      <Link className={link} href={agilitasEvidenceHref(project.id, scope, {}, '/media/intelligence')}>PR Intelligence</Link>
      <a className={link} href="#india-events">India event groups</a>
      <a className={link} href="#articles">Article evidence</a>
      {scope.source && <Link className={link} href={agilitasEvidenceHref(project.id, scope, { source: '' }, '/media/markets')}>Show all sources</Link>}
    </div>

    <div className="mb-3 grid gap-3 sm:grid-cols-3">
      {Object.entries(articleMarkets).map(([key, label]) => <Link key={key} href={pageHref({ market: key, articles: 1 }, 'articles')}
        aria-current={selected === key ? 'page' : undefined}
        className={`panel p-4 hover:border-sky-500/40 ${selected === key ? 'border-sky-500/40' : ''}`}>
        <span className="text-sm text-slate-300">{label}</span>
        <span className="mt-1 block text-2xl font-semibold tabular-nums">{fmtNum(report.articles.filter(({ market }) => market === key).length)}</span>
        <span className="text-xs text-sky-300">View articles</span>
      </Link>)}
    </div>
    <p className="mb-4 text-xs text-slate-400">Market is assigned from geography in the headline or available lead text. The publication’s country is recorded separately. Articles with no clear market remain under Market unclear.
      {report.hokaProject && ` Includes ${fmtNum(report.partnerArticles)} articles naming Agilitas on its own or alongside Hoka.`}
    </p>

    <section id="india-events" className="mb-6 scroll-mt-4" aria-labelledby="india-events-heading">
      <h2 id="india-events-heading" className="mb-2 text-base font-semibold">India event groups</h2>
      <p className="mb-3 text-sm text-slate-400">{fmtNum(report.india.length)} unique India-specific articles · {fmtNum(report.instagram.length)} Instagram posts · {fmtNum(report.events.length)} {report.events.length === 1 ? 'event' : 'events'}. Posts from registered India handles and Listening posts with India context are included. Agilitas Brand Intelligence groups items with matching story evidence. Unmatched items stay in the source totals.</p>
      <div className="panel mb-4 overflow-x-auto p-4">
        <h3 className="mb-2 text-sm font-semibold">India coverage by source</h3>
        {report.sources.length ? <table className="min-w-full text-left text-xs tabular-nums">
          <thead className="border-b border-white/10 text-slate-400"><tr>
            {['Source', 'Articles', 'Posts', 'Likes / reactions', 'Comments', 'Shares', 'Views'].map((name) =>
              <th key={name} scope="col" className="whitespace-nowrap py-2 pr-3">{name}</th>)}
          </tr></thead>
          <tbody>{report.sources.map(({ source, articles, posts, interactions }) => <tr key={source} className="border-b border-white/5">
            <th scope="row" className="py-2 pr-3 font-medium">{sourceLabel(source)}</th>
            {[articles, posts, interactions.likes, interactions.comments, interactions.shares, interactions.views].map((value, index) =>
              <td key={index} className="py-2 pr-3">{number(value)}</td>)}
          </tr>)}</tbody>
        </table> : <p className="text-sm text-slate-400">No India coverage in the selected scope.</p>}
        <p className="mt-2 text-xs text-slate-400">A dash means no metric was reported. Instagram engagement uses the latest available post counters.</p>
      </div>
      <div className="space-y-3">
        {report.events.slice((eventPage - 1) * 12, eventPage * 12).map((event) => <EventCard key={event.id} event={event} indiaTime />)}
      </div>
      {report.events.length > 12 && <nav aria-label="Event pages" className="my-3 flex gap-4 text-sm">
        {eventPage > 1 && <Link href={pageHref({ events: eventPage - 1 }, 'india-events')} className={link}>Previous events</Link>}
        <span>Page {eventPage} of {Math.ceil(report.events.length / 12)}</span>
        {eventPage * 12 < report.events.length && <Link href={pageHref({ events: eventPage + 1 }, 'india-events')} className={link}>Next events</Link>}
      </nav>}
      {report.ungrouped.length > 0 && <details className="panel mt-3 p-4">
        <summary className="cursor-pointer text-sm font-medium text-sky-300">Ungrouped evidence · {fmtNum(report.ungrouped.length)} items</summary>
        <ul className="mt-2 divide-y divide-white/5">{report.ungrouped.map(({ mention, owned }) => <li key={mention.id} className="py-2 text-sm">
          {webUrl(mention.url) ? <a href={webUrl(mention.url)!} target="_blank" rel="noreferrer" className={link}>{mention.title || mention.content}</a>
            : <span>{mention.title || mention.content}</span>}
          <p className="text-xs text-slate-400">{owned ? 'Owned Instagram' : sourceLabel(mention.source)} · {date.format(mention.publishedAt)}</p>
        </li>)}</ul>
      </details>}
    </section>

    <section id="articles" className="panel scroll-mt-4 p-4" aria-labelledby="market-article-heading">
      <h2 id="market-article-heading" className="mb-2 text-base font-semibold">{articleMarkets[selected]} article evidence</h2>
      {articles.length ? <ul className="divide-y divide-white/10">
        {articles.slice((articlePage - 1) * 30, articlePage * 30).map((article) => {
          const { mention, signal, coverage } = article;
          const url = webUrl(mention.url);
          const title = mention.title || mention.content;
          return <li key={mention.id} className="py-2 text-sm">
            {url ? <a href={url} target="_blank" rel="noreferrer" className={link}>{title}</a> : <span>{title}</span>}
            <p className="text-xs text-slate-400">{marketPublication(article)} · {sourceLabel(mention.source)} · {date.format(mention.publishedAt)}
              {report.hokaProject && ` · ${coverageLabel[coverage]}`}{signal && ` · Market cue “${signal}”`}
            </p>
          </li>;
        })}
      </ul> : <p className="text-sm text-slate-400">No matching articles.</p>}
      {articles.length > 30 && <nav aria-label="Article pages" className="mt-3 flex gap-4 text-sm">
        {articlePage > 1 && <Link href={pageHref({ articles: articlePage - 1 }, 'articles')} className={link}>Previous articles</Link>}
        <span>Page {articlePage} of {Math.ceil(articles.length / 30)}</span>
        {articlePage * 30 < articles.length && <Link href={pageHref({ articles: articlePage + 1 }, 'articles')} className={link}>Next articles</Link>}
      </nav>}
    </section>
  </>;
}
