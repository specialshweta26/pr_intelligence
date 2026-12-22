import { getAgilitasScope } from '@/lib/agilitas-scope-server';
import { agilitasDayCount, agilitasParams } from '@/lib/agilitas-scope';
import Link from 'next/link';
import { cookies } from 'next/headers';
import { getCurrentProject, listeningChannels, listeningData } from '@/lib/data';
import { PageHeader, MentionCard, EmptyState, fmtNum } from '@/components/ui';
import { articleCoverage } from '@/lib/article-enrich';
import { getT } from '@/lib/i18n';
import { projectSources } from '@/lib/metrics-data';
import { sourceLabel } from '@/lib/source-label';
import { SearchBox } from '@/components/search-box';
import { TranslateBar } from '@/components/translate-bar';
import { translateMentions, TRANSLATE_LANGS, type Translated } from '@/lib/translate';
import { isOne8Project, one8LeadLabels } from '@/lib/one8-coverage';
import { EventCard } from '@/components/event-card';
import { InstagramHashtagResults } from '@/components/instagram-hashtag-results';
import { instagramWatchlist, instagramWatchlistReportKey, type InstagramWatchlistReport } from '@/lib/instagram-watchlist';
import { countryName } from '@/lib/country-codes';
import { getMeta } from '@/lib/db';
import { getConnectorCredStatuses } from '@/lib/connector-credentials';
import type { SourceStatus } from '@/lib/ingest';
import { sourceStatuses } from '@/lib/youtube/status';

const SENTIMENTS = ['positive', 'neutral', 'negative'];
const PERIODS = [
  { v: 1, l: '24 hours', k: 'listening.h24' }, { v: 7, l: '7 days', k: 'listening.d7' },
  { v: 30, l: '30 days', k: 'listening.d30' }, { v: 90, l: '90 days', k: 'listening.d90' },
];
const PRIMARY_CHANNELS = ['instagram', 'facebook', 'x', 'youtube', 'linkedin', 'linkedin_web', 'tiktok'];

function buildQS(params: Record<string, string | number | undefined>) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') qs.set(k, String(v));
  }
  const s = qs.toString();
  return s ? `?${s}` : '';
}

export const metadata = { title: 'Listening' };

export default async function ListeningPage({ searchParams }: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const t = await getT();
  const project = await getCurrentProject();
  if (!project) return <EmptyState message={t('ui.noProject', 'No project configured.')} />;
  const [sp, global] = await Promise.all([searchParams, getAgilitasScope()]);
  const one8 = isOne8Project(project);
  const eventView = sp.coverage === 'events';
  const requestedEvent = Number(sp.event);
  const requestedDays = Number(sp.giorni);
  const days = global ? agilitasDayCount(global) : Number.isFinite(requestedDays) && requestedDays > 0
    ? (eventView ? Math.min(requestedDays, 90) : requestedDays) : undefined;
  const one8Scope = !one8 || sp.coverage === 'all' || eventView ? undefined
    : sp.coverage === 'kohli' || sp.coverage === 'brand' || sp.coverage === 'unclear'
      ? sp.coverage
      : (sp.query || sp.ids) && !sp.coverage ? undefined : 'coverage';
  const semanticTerms = sp.st ? sp.st.split('|').filter(Boolean) : undefined;
  const source = global?.source ?? sp.fonte;
  // Links saved before YouTube had its own type ask for YouTube posts.
  const kind = sp.tipo === 'post' && source === 'youtube' ? 'video' : (['article', 'post', 'video'] as const).find((value) => value === sp.tipo);
  const filters: Parameters<typeof listeningData>[1] = {
    source, sentiment: sp.sentiment, language: sp.lingua,
    country: sp.country === 'unknown' || /^[a-z]{2}$/.test(sp.country ?? '') ? sp.country : undefined,
    q: sp.q, days, topic: sp.topic?.trim().slice(0, 100), community: sp.community?.trim().slice(0, 240),
    page: sp.pagina ? Number(sp.pagina) : 1,
    semanticTerms,
    keywords: sp.kw ? sp.kw.split('|').filter(Boolean).slice(0, 40) : undefined,
    emotion: /^[a-z]{1,20}$/.test(sp.emotion ?? '') ? sp.emotion : undefined,
    minRelevance: sp.rilevanza ? Number(sp.rilevanza) : undefined,
    author: sp.autore,
    authors: sp.autori ? sp.autori.split('|').filter(Boolean) : undefined,
    ids: sp.ids ? sp.ids.split(',').map(Number).filter((n) => Number.isFinite(n) && n > 0) : undefined,
    kind,
    sortBy: (sp.ordina as 'data' | 'engagement' | 'rilevanza' | undefined) ?? 'data',
    queryId: sp.query,
    allCoverage: sp.coverage === 'all',
    one8Scope,
    events: eventView,
    eventId: eventView && Number.isSafeInteger(requestedEvent) && requestedEvent > 0 ? requestedEvent : undefined,
  };
  const planQueries = (project.queryPlan?.queries ?? []).filter((q) => q.enabled);
  const showChannels = !eventView && filters.kind !== 'article' && (!one8Scope || one8Scope === 'coverage');
  const showHashtags = project.mode === 'listening' && !eventView && filters.kind !== 'article'
    && (!filters.source || filters.source === 'instagram');
  const [data, coverage, channels, sourceStatus, credentials, instagramReport] = await Promise.all([
    listeningData(project.id, filters),
    articleCoverage(project.id),
    showChannels ? listeningChannels(project.id, filters) : [],
    showChannels ? sourceStatuses(project.id) : null,
    showChannels || showHashtags ? getConnectorCredStatuses() : null,
    showHashtags ? getMeta<InstagramWatchlistReport>(instagramWatchlistReportKey(project.id)) : null,
  ]);
  const configured = new Set(PRIMARY_CHANNELS.filter((source) => credentials?.[source]?.configured));
  // Le fonti del FILTRO sono quelle che il progetto contiene davvero: un
  // progetto nato da file ha 'linkedin' o 'instagram-feed', che nell'elenco
  // dei connettori non esistono e restavano invisibili.
  const sources = await projectSources(project.id);

  // Reading language chosen by the user: translates the current page (cached in DB)
  const readLang = (await cookies()).get('sr_translate')?.value ?? null;
  const translations: Map<number, Translated> = readLang
    ? await translateMentions(data.rows, readLang)
    : new Map();

  const current = {
    fonte: sp.fonte, sentiment: sp.sentiment, lingua: sp.lingua, q: sp.q, st: sp.st,
    giorni: sp.giorni, rilevanza: sp.rilevanza, autore: sp.autore, autori: sp.autori, ids: sp.ids,
    tipo: kind,
    ordina: sp.ordina,
    query: sp.query,
    country: filters.country, topic: filters.topic, community: filters.community,
    kw: sp.kw, emotion: filters.emotion,
    coverage: eventView ? 'events' : one8 ? one8Scope ?? 'all' : undefined,
    event: filters.eventId ? sp.event : undefined,
  };
  const totalPages = Math.max(1, Math.ceil(data.total / data.pageSize));

  return (
    <>
      <PageHeader title={one8 && one8Scope ? 'one8 Listening' : t('page.listening.title', 'Listening')}
        subtitle={data.itemTotal === null ? `${fmtNum(data.total)} ${t('listening.found', 'mentions found')}`
          : `${fmtNum(data.total)} ${data.total === 1 ? 'event' : 'events'} · ${fmtNum(data.itemTotal)} coverage ${data.itemTotal === 1 ? 'item' : 'items'} · Last ${filters.days || 90} days`} />

      <div className="mb-4 flex flex-wrap gap-2 text-xs">
          <Link href={`/intelligence/evidence?${new URLSearchParams({
            // The page's own source comes after the shared filters, whose empty source would drop it.
            ...(global ? Object.fromEntries(agilitasParams(global)) : [1, 7, 30, 90, 180, 365].includes(days ?? 90) ? { period: days === 1 ? 'today' : `${days ?? 90}d` } : {}),
            brand: String(project.id),
            ...(filters.kind ? { kind: filters.kind } : filters.source === 'instagram' ? { kind: 'post' } : {}),
            ...(filters.source ? { source: filters.source } : {}),
            ...(filters.country ? { country: filters.country } : {}),
            ...(filters.language ? { language: filters.language } : {}),
            ...(filters.sentiment ? { sentiment: filters.sentiment } : {}),
            ...(filters.q ? { q: filters.q } : {}),
            ...(filters.topic ? { topic: filters.topic } : {}),
            ...(filters.community ? { community: filters.community } : {}),
          })}`} className="rounded-full bg-white/5 px-3 py-1.5 text-sky-300 hover:bg-sky-500/15">Evidence explorer</Link>
          {(one8 ? [
            ['coverage', 'one8 coverage'], ['events', 'Events & launches'], ['kohli', one8LeadLabels.kohli],
            ['brand', one8LeadLabels.brand], ['unclear', one8LeadLabels.unclear], ['all', 'All project coverage'],
          ] : [['', 'Mentions'], ['events', 'Events & launches']]).map(([value, label]) => (
            <Link key={value} href={`/listening${buildQS({ ...current, query: value === 'events' && !one8 ? current.query : undefined, ids: undefined, tipo: undefined, coverage: value, event: undefined })}`}
              aria-current={(current.coverage ?? '') === value ? 'page' : undefined}
              className={`rounded-full px-3 py-1.5 ${(current.coverage ?? '') === value ? 'bg-sky-500/20 text-sky-300' : 'bg-white/5 text-slate-300'}`}>
              {label}
            </Link>
          ))}
      </div>

      {showHashtags && (configured.has('instagram') || instagramReport || filters.source === 'instagram') && (
        <InstagramHashtagResults projectId={project.id} report={instagramReport}
          hashtags={instagramWatchlist(project)} configured={configured.has('instagram')} />
      )}

      <div className="mb-4 flex flex-wrap items-center gap-2 text-xs">
        <div className="mr-2"><SearchBox /></div>
        {([['topic', filters.topic], ['community', filters.community], ['emotion', filters.emotion], ['kw', filters.keywords?.join(', ')]] as const).map(([key, value]) => value && (
          <Link key={key} aria-label={`Remove ${key} filter`} href={`/listening${buildQS({ ...current, [key]: undefined })}`}
            className="rounded-full bg-sky-500/15 px-3 py-1 text-sky-200">{{ topic: 'Topic', community: 'Community', emotion: 'Emotion', kw: 'Mentions of' }[key]} · {value} ×</Link>
        ))}
        <TranslateBar current={readLang} langs={TRANSLATE_LANGS} />
        {semanticTerms && (
          <span className="flex items-center gap-1 rounded-full bg-violet-500/15 px-2.5 py-1 text-violet-300"
            title={semanticTerms.join(', ')}>
            ✨ semantic search: {semanticTerms.length} terms
          </span>
        )}

        <FilterGroup label={t('ui.kind', 'Type')} items={[
          { value: 'article', label: t('ui.articles', 'articles') },
          { value: 'post', label: 'social posts' },
          { value: 'video', label: 'YouTube videos' },
        ]} param="tipo" current={current} />
        {planQueries.length > 0 && (
          <FilterGroup label="Query" items={planQueries.map((q) => ({ value: q.id, label: q.name }))}
            param="query" current={current} clearCoverage={one8 && !eventView} />
        )}
        {!global?.source && <FilterGroup label={t('ui.source', 'Source')} items={sources.map((s) => ({ value: s.id, label: sourceLabel(s.id) }))}
          param="fonte" current={current} />}
        <FilterGroup label={t('ui.sentiment', 'Sentiment')} items={SENTIMENTS.map((s) => ({ value: s, label: s }))}
          param="sentiment" current={current} />
        {!global && <FilterGroup label={t('ui.period', 'Period')} items={PERIODS.map((p) => ({ value: String(p.v), label: t(p.k, p.l) }))}
          param="giorni" current={current} />}
        <FilterGroup label={t('ui.language', 'Language')} items={data.languages.map((l) => ({ value: l.language!, label: l.language!.toUpperCase() }))}
          param="lingua" current={current} />
        <FilterGroup label="Source country" items={data.countries.map(({ country }) => ({
          value: country, label: country === 'unknown' ? 'Unknown' : countryName(country),
        }))} param="country" current={current} />
        <FilterGroup label={t('ui.relevance', 'Relevance')} items={[{ value: '4', label: '★ ≥ 4' }, { value: '5', label: '★ 5' }]}
          param="rilevanza" current={current} />
        <FilterGroup label={t('ui.sort', 'Sort')} items={[
          { value: 'engagement', label: 'engagement' }, { value: 'rilevanza', label: 'relevance' },
        ]} param="ordina" current={current} />
        {sp.fonte && sources.some((s) => s.id === sp.fonte) && (
          <Link href={`/source/${sp.fonte}`}
            className="flex items-center gap-1 rounded-full border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 font-semibold text-sky-300 transition hover:bg-sky-500/25"
            title={`Full channel analysis of ${sourceLabel(sp.fonte)}: volume, sentiment, topics and authors compared with the whole project`}>
            {/* Il nome va preso dal vocabolario, non dal catalogo dei connettori:
                una fonte arrivata da un foglio Excel non ha una voce lì, e
                leggerla faceva cadere l'intera pagina. */}
            🔬 {t('listening.deepdive', 'Deep-dive')} {sourceLabel(sp.fonte)} →
          </Link>
        )}
        {sp.autore && (
          <span className="flex items-center gap-1 rounded-full bg-sky-500/15 px-2.5 py-1 text-sky-300">
            author: {sp.autore}
          </span>
        )}
        {sp.ids && (
          <span className="flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-1 text-amber-300">
            a specific set of {filters.ids?.length ?? 0} posts (from a narrative)
          </span>
        )}
        {sp.autori && (
          <span className="flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-1 text-amber-300">
            posts from {filters.authors?.length ?? 0} accounts (from a narrative)
          </span>
        )}

        {(sp.coverage || sp.query || sp.tipo || sp.fonte || sp.sentiment || sp.lingua || sp.country || sp.q || sp.st || sp.giorni || sp.rilevanza || sp.autore || sp.autori || sp.ids || sp.ordina) && (
          <Link href="/listening"
            className="flex items-center gap-1.5 rounded-full border border-sky-500/40 bg-sky-500/10 px-3.5 py-1.5 font-semibold text-sky-300 transition hover:bg-sky-500/25">
            ↺ {one8 ? 'Clear filters' : t('ui.showAll', 'Show all')}
          </Link>
        )}
      </div>

      {showChannels && (project.mode === 'listening' || channels.length > 0) && (
        <ChannelBreakdown channels={channels} sourceStatus={sourceStatus} current={current}
          tracked={global?.source ? [global.source] : project.mode === 'listening'
            ? PRIMARY_CHANNELS.filter((source, index) => (index < 3 || configured.has(source)) && (!kind || (source === 'youtube') === (kind === 'video')))
            : []}
          configured={configured} />
      )}

      {/* Copertura del testo pieno: senza questa riga, un progetto alimentato
          solo da Google News sembrerebbe semplicemente rotto. */}
      {data.events?.some((event) => event.one8) && (
        <p className="mb-3 text-xs text-slate-400">Lead is estimated from headlines and captions. Event labels use direct coverage only. Related product posts are marked separately and included in source totals.</p>
      )}
      {!global && !data.events && coverage.articles > 0 && (
        <p className="mb-3 text-xs leading-relaxed text-slate-500">
          <span className="text-slate-400">
            {fmtNum(coverage.withText)} of {fmtNum(coverage.articles)} articles can be read in full here.
          </span>
          {coverage.opaque > 0 && (
            <> {fmtNum(coverage.opaque)} come from Google News, whose links do not lead to the publisher,
              so their text cannot be retrieved — add that outlet’s RSS feed in Projects to get the full pieces.</>
          )}
          {coverage.withText === 0 && coverage.opaque < coverage.articles && (
            <> Extraction runs with the daily cycle: press “Refresh now” to fetch them straight away.</>
          )}
        </p>
      )}

      <div className="flex flex-col gap-2">
        {data.events?.length ? data.events.map((event) => <EventCard key={event.id} event={event} translations={translations}
          campaignHref={'/media/campaigns' + buildQS({ event: event.id, days, country: filters.country, query: filters.queryId })} />)
          : data.rows.length
          ? data.rows.map((m) => (
              <MentionCard key={m.id} m={m} translated={translations.get(m.id)}
                highlight={semanticTerms ?? (sp.q ? [sp.q] : [])} keywords={project.keywords} />
            ))
          : <EmptyState message={eventView ? 'No events match these filters.' : t('listening.noMentions', 'No mentions with these filters.')} />}
      </div>

      {totalPages > 1 && (
        <div className="mt-4 flex items-center justify-center gap-3 text-sm">
          {data.page > 1 && (
            <Link className="text-sky-400 hover:text-sky-300" href={`/listening${buildQS({ ...current, pagina: data.page - 1 })}`}>← {t('ui.previous', 'previous')}</Link>
          )}
          <span className="text-slate-500">{t('ui.page', 'page')} {data.page} {t('ui.of', 'of')} {totalPages}</span>
          {data.page < totalPages && (
            <Link className="text-sky-400 hover:text-sky-300" href={`/listening${buildQS({ ...current, pagina: data.page + 1 })}`}>{t('ui.next', 'next')} →</Link>
          )}
        </div>
      )}
    </>
  );
}

function ChannelBreakdown({ channels, tracked, configured, sourceStatus, current }: {
  channels: Awaited<ReturnType<typeof listeningChannels>>;
  tracked: string[];
  configured: Set<string>;
  sourceStatus: SourceStatus | null;
  current: Record<string, string | undefined>;
}) {
  const sources = new Set([...tracked, ...channels.map(({ source }) => source)]);
  const bySource = new Map(channels.map((channel) => [channel.source, channel]));
  const metric = (value: number | null | undefined) => value == null ? '—' : fmtNum(value);

  return (
    <section className="panel mb-5 p-4" aria-labelledby="channel-breakdown">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="channel-breakdown" className="font-semibold text-slate-200">Social channels</h2>
        <Link href="/impostazioni/fonti" className="text-xs text-sky-300 hover:underline">Manage sources</Link>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full whitespace-nowrap text-left text-xs text-slate-300">
          <caption className="sr-only">Social posts, reported interactions and sentiment by channel</caption>
          <thead className="border-b border-white/10 text-slate-400">
            <tr>
              {['Channel', 'Posts', 'Likes / reactions', 'Comments / replies', 'Shares / reposts', 'Views / impressions', 'Sentiment (+ / neutral / −)'].map((heading) => (
                <th key={heading} scope="col" className="py-2 pr-4 font-medium last:pr-0">{heading}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[...sources].map((source) => {
              const row = bySource.get(source);
              const status = sourceStatus?.[source];
              const selected = current.fonte === source;
              const state = tracked.includes(source) && !configured.has(source) ? 'Setup needed'
                : status?.ok === false ? 'Last collection failed'
                  : configured.has(source) && !status ? 'Awaiting collection' : null;
              const scored = (row?.positive ?? 0) + (row?.neutral ?? 0) + (row?.negative ?? 0);
              return (
                <tr key={source} className={`border-b border-white/5 align-top last:border-0 ${selected ? 'bg-sky-500/10' : ''}`}>
                  <th scope="row" className="py-2 pr-4 font-medium">
                    {row ? (
                      <Link href={`/listening${buildQS({ ...current, fonte: selected ? undefined : source })}`}
                        className="text-sky-300 hover:underline" aria-current={selected ? 'true' : undefined}>
                        {sourceLabel(source)}
                      </Link>
                    ) : sourceLabel(source)}
                    {state && <span className="mt-0.5 block font-normal text-amber-300">{state}</span>}
                  </th>
                  <td className="py-2 pr-4 tabular-nums">
                    {metric(row?.posts ?? (state ? null : 0))}
                    {row && <span className="mt-0.5 block text-slate-400">{metric(row.measured)} with interaction data</span>}
                  </td>
                  <td className="py-2 pr-4 tabular-nums">{metric(row?.likes)}</td>
                  <td className="py-2 pr-4 tabular-nums">{metric(row?.comments)}</td>
                  <td className="py-2 pr-4 tabular-nums">{metric(row?.shares)}</td>
                  <td className="py-2 pr-4 tabular-nums">{metric(row?.views)}</td>
                  <td className="py-2 tabular-nums">{row && scored ? [row.positive, row.neutral, row.negative].map(metric).join(' / ') : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-slate-400">Matches the current Listening filters. Select a channel to filter the feed. A dash means the data is unavailable.</p>
    </section>
  );
}

function FilterGroup({ label, items, param, current, clearCoverage }: {
  label: string;
  items: { value: string; label: string }[];
  param: string;
  current: Record<string, string | undefined>;
  clearCoverage?: boolean;
}) {
  const active = current[param];
  return (
    <span className="flex items-center gap-1">
      <span className="text-slate-500">{label}:</span>
      {items.map((it) => {
        const isActive = active === it.value;
        const next = { ...current, [param]: isActive ? undefined : it.value,
          ...(clearCoverage ? { coverage: undefined } : {}) };
        return (
          <Link
            key={it.value}
            href={`/listening${buildQS(next)}`}
            className={`rounded-full px-2.5 py-1 transition ${
              isActive ? 'bg-sky-500/20 text-sky-300' : 'bg-white/5 text-slate-400 hover:text-slate-200'
            }`}
          >
            {it.label}
          </Link>
        );
      })}
    </span>
  );
}
