import { agilitasEvidenceHref, topicPostsHref } from '@/lib/agilitas-evidence';
import { getAgilitasScope } from '@/lib/agilitas-scope-server';
import { agilitasParams } from '@/lib/agilitas-scope';
import Link from 'next/link';
import { getBrandEvents, getCurrentProject } from '@/lib/data';
import { prIntelligence, publicationName } from '@/lib/pr-intelligence';
import { hasBaseline } from '@/lib/intelligence-query';
import { editorialEventItems } from '@/lib/media-relations';
import { coverageProminence } from '@/lib/coverage-decision';
import { countryName } from '@/lib/country-codes';
import { outletTiers } from '@/lib/outlet-options';
import { one8LeadLabels } from '@/lib/one8-coverage';
import { Count, StatLink } from '@/components/insight-kit';
import { PageHeader, EmptyState } from '@/components/ui';
import { VolumeChart } from '@/components/charts';

export const metadata = { title: 'PR Intelligence' };

const num = new Intl.NumberFormat('en-IN');
const date = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
const periods = [7, 30, 45] as const;
const pct = (value: number | null) => value === null ? '—' : `${value.toFixed(1)}%`;
const genres = { positive: 'Positive', neutral: 'Neutral', negative: 'Negative', unclassified: 'Unclassified' };

export default async function PrIntelligencePage({ searchParams }: { searchParams: Promise<{ days?: string; country?: string }> }) {
  const [project, params, global] = await Promise.all([getCurrentProject(), searchParams, getAgilitasScope()]);
  if (!project) return <EmptyState message="Choose a project to see PR Intelligence." />;
  const days = periods.find((period) => String(period) === params.days) ?? 30;
  const country = typeof params.country === 'string' && /^(unknown|[a-z]{2})$/.test(params.country) ? params.country : undefined;
  const [report, events, baseline] = await Promise.all([
    prIntelligence(project, days, country),
    getBrandEvents(project.id, { days, country }),
    global ? hasBaseline({ project, scope: { ...global, kind: 'article' } }) : true,
  ]);
  // These figures drop repeats and press releases, so they open their exact articles.
  const exact = (ids: number[]) => agilitasEvidenceHref(project.id, global, { coverage: 'all', giorni: global ? undefined : days, ids: ids.slice(0, 400).join(',') }, '/listening');
  const group = (key: string) => exact(report.ids[key] ?? []);
  const topEvents = events.map((event) => {
    const press = editorialEventItems(event.items).filter(({ related }) => !related);
    return { event, press: press.length, publishers: new Set(press.map(({ mention }) => publicationName(mention)).filter((name) => name !== 'Unknown publication')).size,
      recent: press.filter(({ mention }) => mention.publishedAt.getTime() >= report.now.getTime() - 7 * 86_400_000).length };
  }).filter(({ press }) => press > 0)
    .sort((a, b) => b.recent - a.recent || b.publishers - a.publishers || b.press - a.press).slice(0, 6);
  const change = report.previous ? (report.total / report.previous - 1) * 100 : null;
  const sourceCountry = country ? country === 'unknown' ? 'Unknown source country' : countryName(country) : 'All source countries';
  const eventLink = `/listening?coverage=events&giorni=${days}${country ? `&country=${encodeURIComponent(country)}` : ''}`;

  const articles = (filters: Record<string, string | undefined> = {}) => agilitasEvidenceHref(project.id, global, {
    ...(global ? {} : { rs: '1', period: `${days}d` }), kind: 'article', country, ...filters });

  return (
    <>
      <PageHeader title="PR Intelligence" subtitle={`${report.brand} · ${sourceCountry} · ${global ? `${global.start} to ${global.end} IST` : `last ${days} days`}`} />
      <form className="mb-4 flex flex-wrap items-end gap-3" action="/media/intelligence">
        {!global && <label className="text-xs text-slate-400">Period
          <select name="days" defaultValue={days} className="ml-2 rounded border border-[var(--border)] bg-[var(--panel)] p-2 text-slate-200">
            {periods.map((period) => <option key={period} value={period}>Last {period} days</option>)}
          </select>
        </label>}
        <label className="text-xs text-slate-400">Source country
          <select name="country" defaultValue={country ?? ''} className="ml-2 rounded border border-[var(--border)] bg-[var(--panel)] p-2 text-slate-200">
            <option value="">All source countries</option>
            {[...new Set([...report.countries, ...(country ? [country] : [])])].sort().map((code) =>
              <option value={code} key={code}>{code === 'unknown' ? 'Unknown' : countryName(code)}</option>)}
          </select>
        </label>
        <button type="submit" className="rounded bg-sky-500 px-3 py-2 text-xs font-semibold text-slate-950">Apply</button>
        <Link href="/media" className="ml-auto text-sm text-sky-300 hover:underline">Media monitoring</Link>
      </form>
      <div className="mb-4 flex flex-wrap gap-4 text-sm">
        <Link href={`/intelligence/evidence?${new URLSearchParams({ ...(global ? Object.fromEntries(agilitasParams(global)) : { period: `${days}d` }), brand: String(project.id), kind: 'article', ...(country ? { country } : {}) })}`} className="text-sky-300 hover:underline">Article evidence explorer</Link>
        <Link href="/media/review" className="text-sky-300 hover:underline">Coverage review</Link>
        <Link href={agilitasEvidenceHref(project.id, global, { period: global ? undefined : '90d' }, '/media/markets')} className="text-sky-300 hover:underline">Market coverage and India events</Link>
        <Link href="/media/collection" className="text-sky-300 hover:underline">Collection breakdown</Link>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Metric title="Unique editorial articles" href={exact(report.benchmark[0].ids)} value={num.format(report.total)}
          note={!baseline ? 'No baseline yet: Agilitas Brand Intelligence was not collecting in the previous period' : change === null ? `${num.format(report.previous)} in the previous ${days} days` : `${change >= 0 ? '+' : ''}${pct(change)} vs previous ${days} days`} />
        <Metric title="Known publications" href="#publications" value={num.format(report.publications.filter(({ name }) => name !== 'Unknown publication').length)} />
        <Metric title="Editorial share of voice" href="#share-of-voice" value={pct(report.benchmark[0].share)} note="Among monitored competitors" />
        <Metric title="Press releases" href="/media/review" value={num.format(report.releases)} note="From recognized release sources" />
      </div>

      <div className="mt-4 space-y-4">
        <div className="grid gap-4 lg:grid-cols-3">
          <section className="panel p-4 lg:col-span-2">
            <h2 className="mb-2 text-sm font-semibold">Editorial coverage over time</h2>
            {report.total > 0 ? <VolumeChart data={report.daily} href={articles()} /> : <EmptyState message="No matching editorial articles in this period." />}
          </section>
          <section className="panel p-4">
            <h2 className="mb-2 text-sm font-semibold">Editorial sentiment</h2>
            <dl className="space-y-2 text-sm">
              {Object.entries(report.sentiment).map(([tone, n]) => <div key={tone} className="flex justify-between gap-4 border-b border-white/5 pb-1">
                <dt className="text-slate-400">{genres[tone as keyof typeof genres]}</dt><dd><Count value={n} href={group(`sentiment:${tone}`)} label={`${tone} articles`} /></dd>
              </div>)}
            </dl>
            <p className="mt-3 text-xs text-slate-400">
              {report.reach.available ? `${num.format(report.reach.sum)} summed reported reach across ${num.format(report.reach.available)} articles. Audiences can overlap.`
                : 'The collected editorial articles have no reported reach.'}
            </p>
            {report.one8 && (
              <div className="mt-4 border-t border-white/10 pt-3">
                <h3 className="mb-2 text-sm font-semibold">Who leads one8 coverage?</h3>
                <dl className="space-y-1 text-xs text-slate-300">
                  {Object.entries(report.lead).map(([label, count]) => <div key={label} className="flex justify-between">
                    <dt>{one8LeadLabels[label as keyof typeof one8LeadLabels]}</dt><dd><Count value={count} href={group(`lead:${label}`)} label={`${one8LeadLabels[label as keyof typeof one8LeadLabels]} articles`} /></dd>
                  </div>)}
                </dl>
              </div>
            )}
          </section>
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <section id="publications" className="panel scroll-mt-4 p-4">
            <h2 className="mb-2 text-sm font-semibold">Top publications</h2>
            <table className="w-full text-left text-xs text-slate-300">
              <thead className="border-b border-white/10 text-slate-400"><tr><th scope="col" className="py-2">Publication</th><th scope="col">Tier</th><th scope="col">Articles</th><th scope="col">Positive</th><th scope="col">Negative</th></tr></thead>
              <tbody>{report.publications.slice(0, 10).map((row) => <tr key={row.name} className="border-b border-white/5">
                <th scope="row" className="py-2 pr-3 font-medium">{row.name}</th>
                <td className="text-slate-400">{row.tier ?? '—'}</td>
                {([['count'], ['positive', 'positive'], ['negative', 'negative']] as const).map(([key, sentiment]) => <td key={key}>
                  <Count value={row[key]} href={group(`publication:${row.key}${sentiment ? `:${sentiment}` : ''}`)} label={`${sentiment ?? ''} articles in ${row.name}`.trim()} /></td>)}
              </tr>)}</tbody>
            </table>
            <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs">
              {report.tiers.map(({ tier, count, ids }) => <div key={tier} className="flex gap-1.5">
                <dt className="text-slate-400">{tier === 'none' ? 'No tier yet' : outletTiers[tier]}</dt>
                <dd><Count value={count} href={exact(ids)} label={`articles in ${tier === 'none' ? 'outlets without a tier' : `tier ${tier} outlets`}`} /></dd>
              </div>)}
              <Link href={agilitasEvidenceHref(project.id, global, {}, '/media/outlets')} className="ml-auto text-sky-300 hover:underline">Rate outlets</Link>
            </dl>
            {report.outletAudience.outlets > 0 && <p className="mt-2 text-xs text-slate-400">
              Outlets with an audience figure ({num.format(report.outletAudience.outlets)} of {num.format(report.outletAudience.of)}) add up to {num.format(report.outletAudience.sum)} monthly readers or viewers. Audiences overlap, so this is potential exposure and not people reached.</p>}
            {report.publications.length === 0 && <p className="mt-2 text-sm text-slate-400">No editorial coverage collected.</p>}
          </section>
          <section id="share-of-voice" className="panel scroll-mt-4 p-4">
            <h2 className="mb-2 text-sm font-semibold">Editorial share of voice</h2>
            <table className="w-full text-left text-xs text-slate-300">
              <thead className="border-b border-white/10 text-slate-400"><tr><th scope="col" className="py-2">Brand</th><th scope="col">Articles</th><th scope="col">Previous</th><th scope="col">Share</th></tr></thead>
              <tbody>{report.benchmark.map((row) => <tr key={row.name} className="border-b border-white/5">
                <th scope="row" className={`py-2 pr-3 font-medium ${row.own ? 'text-sky-300' : ''}`}>{row.name}</th>
                <td><Count value={row.current} href={exact(row.ids)} label={`articles citing ${row.name}`} /></td><td>{baseline ? num.format(row.previous) : '—'}</td><td>{pct(row.share)}</td>
              </tr>)}</tbody>
            </table>
            <p className="mt-3 text-xs text-slate-400">An article naming two tracked brands counts once for each. The share uses the sum of those brand citations.</p>
          </section>
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <section className="panel p-4">
            <div className="mb-2 flex items-baseline justify-between gap-3">
              <h2 className="text-sm font-semibold">Stories gaining traction</h2>
              <Link href={eventLink} className="text-xs text-sky-300 hover:underline">Open event groups</Link>
            </div>
            <ul className="space-y-2">{topEvents.map(({ event, press, publishers, recent }) => <li key={event.id} className="rounded bg-white/5 px-3 py-2">
              <Link href={`${eventLink}&event=${event.id}#event-${event.id}`} className="text-sm text-sky-300 hover:underline">{event.title}</Link>
              <p className="mt-1 text-xs text-slate-400">{press} editorial articles · {publishers} known publications · {recent} articles in last 7 days</p>
            </li>)}</ul>
            {topEvents.length === 0 && <p className="text-sm text-slate-400">No grouped events with editorial coverage.</p>}
          </section>
          <section className="panel p-4">
            <div className="mb-2 flex items-baseline justify-between gap-2">
              <h2 className="text-sm font-semibold">Emerging topics</h2>
              <Link href="/narratives" className="text-xs text-sky-300 hover:underline">Explore narratives</Link>
            </div>
            <ul className="space-y-2">{report.topics.map((topic) => <li key={topic.name} className="flex items-center justify-between gap-2 border-b border-white/5 pb-1 text-xs">
              <Link href={topicPostsHref(topic.name, { scope: global, days, kind: 'article', country })} className="capitalize text-sky-300 hover:underline">{topic.name}</Link><span className="text-slate-400"><Count value={topic.current} href={group(`topic:${topic.name}`)} label={`articles about ${topic.name}`} /> now {baseline && ` · ${topic.previous} previous`}</span>
            </li>)}</ul>
            {report.topics.length === 0 && <p className="text-sm text-slate-400">No topics assigned to editorial articles in this period.</p>}
          </section>
        </div>

        <section className="panel p-4">
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold">Editorial prominence</h2>
            <Link href="/media/review?view=priority" className="text-xs text-sky-300 hover:underline">{num.format(report.priority)} priority articles in this period</Link>
          </div>
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            {Object.entries({ ...coverageProminence, unclassified: 'Unclassified' }).map(([key, label]) => <div key={key}>
              <dt className="text-xs text-slate-400">{label}</dt>
              <dd className="mt-1 tabular-nums"><Count value={report.prominence[key as keyof typeof report.prominence]} href={group(`prominence:${key}`)} label={`${label} articles`} /></dd>
            </div>)}
          </dl>
        </section>
        <section className="panel p-4">
          <div className="mb-2 flex items-baseline justify-between">
            <h2 className="text-sm font-semibold">Key message pull-through</h2>
            <Link href="/messages" className="text-xs text-sky-300 hover:underline">Manage key messages</Link>
          </div>
          {report.messageMatches.length ? <ul className="space-y-2 text-sm">
            {report.messageMatches.map((message) => <li key={message.id} className="flex justify-between gap-3 border-b border-white/5 pb-1">
              <span>{message.text}</span>
              <span className="shrink-0 text-slate-400"><Count value={message.matched} href={exact(message.ids)} label={`articles carrying “${message.text}”`} /> / {report.total} editorial articles</span>
            </li>)}
          </ul> : <p className="text-sm text-slate-400">Add key messages to measure where your intended wording appears in coverage.</p>}
        </section>

        <section className="panel p-4">
          <h2 className="mb-2 text-sm font-semibold">Coverage evidence</h2>
          <ul className="space-y-2">{report.articles.map((article) => <li key={article.id} className="border-b border-white/5 pb-2">
            {article.url ? <a href={article.url} target="_blank" rel="noopener noreferrer" className="text-sm text-sky-300 hover:underline">{article.title}</a>
              : <span className="text-sm">{article.title}</span>}
            <p className="text-xs text-slate-400">{article.publication} · {date.format(article.date)} · {article.release ? 'Press release' : genres[article.tone]}</p>
          </li>)}</ul>
          {report.articles.length === 0 && <p className="text-sm text-slate-400">No matching articles or releases.</p>}
        </section>
        <div className="flex flex-wrap gap-4 text-xs text-sky-300">
          <Link href="/settings" className="hover:underline">Manage RSS feeds</Link>
          <Link href="/impostazioni/fonti" className="hover:underline">Source connections</Link>
          <Link href="/brief" className="hover:underline">Daily brief</Link>
          <Link href="/emv" className="hover:underline">Modeled media value</Link>
        </div>
        <p className="text-xs text-slate-400">Coverage is deduplicated from the available sources. Counts describe media visibility. Business outcomes need separate evidence.</p>
      </div>
    </>
  );
}

function Metric({ title, value, note, href }: { title: string; value: string; note?: string; href: string }) {
  return <StatLink label={title} value={value} note={note} href={href} />;
}
