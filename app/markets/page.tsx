import Link from 'next/link';
import { EmptyState, PageHeader } from '@/components/ui';
import { Count, Delta, NetSentiment, Section, StatLink, ToneBar, fmt, link, sideKeys, sideLabels, signed, YoutubeLocked } from '@/components/insight-kit';
import { SplitMatrix, SplitTable, tab } from '@/components/split-views';
import { TrendChart } from '@/components/trend-chart';
import { getCurrentUser } from '@/lib/auth';
import { brandName } from '@/lib/brand-name';
import { chartEvents } from '@/lib/calendar';
import { getCurrentProject } from '@/lib/data';
import { brandContext, requestScope } from '@/lib/intelligence-context';
import { getSplitPulse, hasBaseline, type BrandPulseRow } from '@/lib/intelligence-query';
import { intelligenceHref, intelligenceKinds, type IntelligenceParams } from '@/lib/intelligence-scope';
import { homeMarket, languageLabel, marketBases, marketLabel, marketMode, marketRegion, type MarketBasis } from '@/lib/markets';
import { netSentiment, portfolioProjects, rank, rateable, tally } from '@/lib/portfolio';
import { sourceLabel } from '@/lib/source-label';
import { themes } from '@/lib/themes';
import { trendPoints } from '@/lib/trend';

export const metadata = { title: 'Country & language' };
const allRegions = [homeMarket, 'other', 'unknown', 'conflict'] as const;
const regionColors = { in: '#d95926', other: '#3987e5', unknown: '#94a3b8', conflict: '#c98500' } as const;
const languageColors = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181'];

/** Group split rows by market region or language, then read one section of them. */
const of = (rows: BrandPulseRow[], section: BrandPulseRow['section'], detail?: (value: string) => boolean) =>
  rows.filter((row) => row.section === section && (!detail || detail(row.detail ?? 'unknown')));
const topThemes = (rows: BrandPulseRow[]) => rank(rows).filter(({ label }) => label !== 'other').map(({ label, items }) => ({ id: label, items }));
const byDetail = (rows: BrandPulseRow[]) => rank(rows.map((row) => ({ ...row, label: row.detail ?? 'unknown' })));

export default async function MarketsPage({ searchParams }: { searchParams: Promise<IntelligenceParams> }) {
  const [project, user, requested, { shown }] = await Promise.all([getCurrentProject(), getCurrentUser(), searchParams.then(requestScope), portfolioProjects()]);
  if (!project || !user) return <EmptyState message="Select a brand to see its countries and languages." />;
  // This page compares every market, so only the content type and source narrow it.
  const scope = { ...requested, market: 'all', basis: undefined, language: undefined, country: undefined };
  const context = await brandContext(project, scope, user);
  const brands = await Promise.all(shown.map(async (entry) => {
    const rows = entry.id === project.id ? null : await getSplitPulse(await brandContext(entry, { ...scope, source: undefined }, user), 'market');
    return { project: entry, rows };
  }));
  const [marketRows, languageRows, baseline] = await Promise.all([getSplitPulse(context, 'market'), getSplitPulse(context, 'language'), hasBaseline(context)]);
  const unfiltered = scope.source ? await getSplitPulse({ ...context, scope: { ...context.scope, source: undefined } }, 'market') : marketRows;
  const evidence = (filters: Record<string, string | undefined> = {}) => intelligenceHref('/intelligence/evidence', context.scope, filters);
  const name = brandName(project.name);
  const all = tally(of(marketRows, 'side'));
  if (!all.items) return <>
    <PageHeader title="Country & language" subtitle={`${name} · ${scope.start} to ${scope.end} IST`} />
    <EmptyState message={`${name} has no items in this period. Choose a longer period, or refresh the brand from the Projects page.`} /></>;

  const region = (id: typeof allRegions[number]) => (market: string) => marketRegion(market) === id;
  const home = tally(of(marketRows, 'side', region(homeMarket)));
  const abroad = tally(of(marketRows, 'side', region('other')));
  const unknown = tally(of(marketRows, 'side', region('unknown')));
  const conflict = tally(of(marketRows, 'side', region('conflict')));
  const regions = allRegions.filter((id) => id !== 'conflict' || conflict.items);
  const events = await chartEvents(project.id, scope, evidence);
  const markets = byDetail(of(marketRows, 'side')).sort((a, b) => Number(a.label === 'unknown') - Number(b.label === 'unknown') || b.items - a.items);
  const languages = byDetail(of(languageRows, 'side')).sort((a, b) => Number(a.label === 'unknown') - Number(b.label === 'unknown') || b.items - a.items);
  const charted = languages.filter(({ label }) => label !== 'unknown').slice(0, languageColors.length);
  const basis = (market: string) => rank(of(marketRows, 'basis', (value) => value === market)).map(({ label, items }) =>
    <span key={label} className="mr-3 block whitespace-nowrap sm:inline">{marketBases[label as MarketBasis]} <Count value={items} href={evidence({ market, basis: label })} label={`${marketLabel(market)} items, ${marketBases[label as MarketBasis]}`} /></span>);
  const themeRows = themes.map(({ id, label }) => ({ key: id, label, cells: regions.map((entry) => rank(of(marketRows, 'theme', region(entry)).filter((row) => row.label === id))[0]) }))
    .filter(({ cells }) => cells.some(Boolean));
  const sources = rank(of(marketRows, 'source'));
  const homeSources = sources.map(({ label }) => ({ key: label, label: sourceLabel(label),
    cells: regions.map((entry) => rank(of(marketRows, 'source', region(entry)).filter((row) => row.label === label))[0]) }));
  const languageSources = sources.map(({ label }) => ({ key: label, label: sourceLabel(label),
    cells: charted.map((language) => rank(of(languageRows, 'source', (value) => value === language.label).filter((row) => row.label === label))[0]) }));
  // Share of the market's items that mention the theme, which is comparable between a large and a small market.
  const themeShare = (index: number, theme: string) => 100 * (themeRows.find(({ key }) => key === theme)?.cells[index]?.items ?? 0) / (rateable([home, abroad][index]) || 1);
  const distinct = rateable(home) >= 10 && rateable(abroad) >= 10 ? themes.filter(({ id }) => id !== 'other')
    .map(({ id, label }) => ({ id, label, home: themeShare(0, id), abroad: themeShare(1, id) }))
    .filter((row) => row.home - row.abroad >= 10).sort((a, b) => (b.home - b.abroad) - (a.home - a.abroad)).slice(0, 4) : [];

  return <>
    <PageHeader title="Country & language" subtitle={`${name} · ${scope.start} to ${scope.end} IST. What belongs to India, what is international, and in which language.`} />
    <nav aria-label="Content type" className="mb-4 flex flex-wrap gap-1">
      {[undefined, ...sideKeys].map((kind) => <Link key={kind ?? 'all'} href={intelligenceHref('/markets', context.scope, { kind })} aria-current={scope.kind === kind ? 'page' : undefined}
        className={tab(scope.kind === kind)}>{kind ? sideLabels[kind] : 'All content'}</Link>)}
    </nav>
    {rateable(all) < all.items && <div className="mb-4"><YoutubeLocked /></div>}

    <div className="mb-5 grid gap-3 md:grid-cols-3">
      <StatLink label={`${name} in India`} color={regionColors.in} value={fmt(home.items)} href={evidence({ market: homeMarket })}
        note={<>{Math.round(100 * home.items / all.items)}% of items · net {signed(netSentiment(home))} · <Delta current={home.items} previous={home.previous} baseline={baseline} /></>} />
      <StatLink label="Other countries" color={regionColors.other} value={fmt(abroad.items)} href={evidence({ market: 'other' })}
        note={<>{Math.round(100 * abroad.items / all.items)}% of items · net {signed(netSentiment(abroad))} · <Delta current={abroad.items} previous={abroad.previous} baseline={baseline} /></>} />
      <StatLink label="Unconfirmed" color={regionColors.unknown} value={fmt(unknown.items)} href={evidence({ market: 'unknown' })}
        note={`${Math.round(100 * unknown.items / all.items)}% of items give no sign of a country, so Agilitas Brand Intelligence does not guess one`} />
      {conflict.items > 0 && <StatLink label="Conflicting evidence" color={regionColors.conflict} value={fmt(conflict.items)} href={evidence({ market: 'conflict' })}
        note="YouTube videos with signs of more than one country, too close to choose" />}
    </div>
    <p className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-400">
      <span>India only:</span>
      <Link className={link} href={intelligenceHref('/', context.scope, { market: homeMarket, kind: undefined })}>Brand overview</Link>
      <Link className={link} href={intelligenceHref('/themes', context.scope, { market: homeMarket })}>Themes &amp; sentiment</Link>
      <Link className={link} href={intelligenceHref('/channels', context.scope, { market: homeMarket, kind: undefined })}>Social channels</Link>
      <Link className={link} href={intelligenceHref('/media/markets', context.scope, { kind: undefined })}>News stories and events</Link>
    </p>

    <div className="mb-5"><TrendChart title={scope.start === scope.end ? 'Markets by hour' : 'Markets over time'} events={events}
      comparison={baseline ? `${scope.previousStart} to ${scope.previousEnd}` : null}
      points={trendPoints(scope, regions.map((id) => ({ key: id, rows: of(marketRows, 'slot', region(id)),
        href: (evidenceFrom, evidenceTo) => evidence({ market: id, evidenceFrom, evidenceTo }) })))}
      series={regions.map((id) => ({ key: id, label: marketLabel(id), color: regionColors[id] }))} /></div>

    <Section className="mb-5" title="Countries" action={<a href="#how" className={link}>How Agilitas Brand Intelligence finds the country</a>}>
      <SplitTable name="Country" total={all.items} baseline={baseline} href={(market, filters) => evidence({ market, ...filters })}
        rows={markets.map((row) => ({ key: row.label, label: marketLabel(row.label), tally: row, themes: topThemes(of(marketRows, 'theme', (value) => value === row.label)),
          note: row.label === 'unknown' ? undefined : basis(row.label) }))} />
    </Section>

    <div className="mb-5 grid gap-5 2xl:grid-cols-2">
      <Section title="What each market talks about" note={distinct.length
        ? `Stronger in India than abroad: ${distinct.map(({ label, home: here, abroad: there }) => `${label} (${Math.round(here)}% of items against ${Math.round(there)}%)`).join(', ')}.`
        : 'Darker cells are the main themes of that market.'}>
        {!themeRows.length ? <p className="text-sm text-slate-400">No themes for this content.</p> : <SplitMatrix name="Theme" columns={regions.map((id) => ({ key: id, label: marketLabel(id) }))} rows={themeRows} href={(theme, market) => evidence({ theme, market })} />}
      </Section>
      <Section title="Where each market talks" note="Darker cells are the main sources of that market.">
        <SplitMatrix name="Source" columns={regions.map((id) => ({ key: id, label: marketLabel(id) }))} rows={homeSources} href={(source, market) => evidence({ source, market })} />
      </Section>
    </div>

    {shown.length > 1 && <Section className="mb-5" title="India and abroad, by brand" note={`${scope.kind ? intelligenceKinds[scope.kind] : 'All content'} from every source.`}>
      <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-sm">
        <thead className="border-b border-white/10 text-xs text-slate-400"><tr><th scope="col" className="py-2 pr-3 text-left font-medium">Brand</th>
          {regions.map((id) => <th key={id} scope="col" className="px-3 text-right font-medium">{marketLabel(id)}</th>)}
          <th scope="col" className="w-56 px-3 text-left font-medium">Sentiment in India</th><th scope="col" className="pl-3 text-left font-medium">Net in India</th></tr></thead>
        <tbody className="divide-y divide-white/5">{brands.map(({ project: entry, rows }) => {
          const data = rows ?? unfiltered;
          const open = (filters: Record<string, string | undefined>) => intelligenceHref('/intelligence/evidence', { ...scope, brand: entry.id, source: undefined }, filters);
          const label = brandName(entry.name);
          const india = tally(of(data, 'side', region(homeMarket)));
          return <tr key={entry.id}>
            <th scope="row" className="py-2 pr-3 text-left font-medium"><Link href={intelligenceHref('/markets', { ...scope, brand: entry.id, source: undefined })} className={link}>{label}</Link></th>
            {regions.map((id) => <td key={id} className="px-3 text-right"><Count value={tally(of(data, 'side', region(id))).items} href={open({ market: id })} label={`${label} items, ${marketLabel(id)}`} /></td>)}
            <td className="px-3"><ToneBar tally={india} label={`${label} in India`} href={(sentiment) => open({ market: homeMarket, sentiment })} /></td>
            <td className="pl-3"><NetSentiment tally={india} /></td>
          </tr>;
        })}</tbody>
      </table></div>
    </Section>}

    {charted.length > 0 && <div className="mb-5"><TrendChart title={scope.start === scope.end ? 'Languages by hour' : 'Languages over time'}
      comparison={baseline ? `${scope.previousStart} to ${scope.previousEnd}` : null}
      points={trendPoints(scope, charted.map(({ label }) => ({ key: label, rows: of(languageRows, 'slot', (value) => value === label),
        href: (evidenceFrom, evidenceTo) => evidence({ language: label, evidenceFrom, evidenceTo }) })))}
      series={charted.map(({ label }, index) => ({ key: label, label: languageLabel(label), color: languageColors[index] }))} /></div>}
    <Section className="mb-5" title="Languages" note="The language of the article or post. A language does not prove a country: English is used in India and abroad.">
      <SplitTable name="Language" total={all.items} baseline={baseline} href={(language, filters) => evidence({ language, ...filters })}
        rows={languages.map((row) => ({ key: row.label, label: languageLabel(row.label), tally: row, themes: topThemes(of(languageRows, 'theme', (value) => value === row.label)) }))} />
    </Section>
    {charted.length > 1 && <Section className="mb-5" title="Languages by source">
      <SplitMatrix name="Source" columns={charted.map(({ label }) => ({ key: label, label: languageLabel(label) }))} rows={languageSources} href={(source, language) => evidence({ source, language })} />
    </Section>}

    <section id="how" className="panel p-4 text-sm text-slate-300">
      <h2 className="font-semibold">How Agilitas Brand Intelligence finds the country</h2>
      <ol className="mt-2 list-decimal space-y-1 pl-5">
        <li>A place, or a price in rupees, named in the headline or the opening text. India is checked first.</li>
        <li>The publisher or author, such as The Economic Times, or a country the source states.</li>
        <li>An Indian language, such as Hindi or Kannada.</li>
      </ol>
      <p className="mt-2 text-slate-400">YouTube videos are judged on their own, by what the channel states and what the video says: <Link href="/youtube/geography" className={link}>YouTube geography</Link>. Instagram and Bluesky do not share an author’s country, so many posts stay “Unconfirmed”. {marketMode(project.marketMode) === 'home' && <>{name} is set as an Indian brand, so its items without a sign of another country count as India. </>}You can correct any item in its evidence list. Comments count as India only on a handle named for India, such as @hoka_ind.
        {!project.countries.length && project.mode !== 'upload' && <> {name} has no country set, so Google News is read from its US edition. <Link href={`/settings?p=${project.id}`} className={link}>Add India to {name}’s countries</Link> to collect more Indian coverage.</>}</p>
    </section>
  </>;
}
