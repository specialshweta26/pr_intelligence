import { APP_NAME } from '@/lib/brand';
import Link from 'next/link';
import { marked } from 'marked';
import { Flame, UploadCloud } from 'lucide-react';
import { briefList, getCurrentProject, getBrandEvents } from '@/lib/data';
import { getTrends } from '@/lib/trends';
import { PageHeader, EmptyState, fmtNum } from '@/components/ui';
import { Delta, EvidenceList, HandleTable, Highlights, Section, StatLink, ThemeTable, ToneBar, fmt, link, sideColors, sideKeys, sideLabels, signed, YoutubeLocked } from '@/components/insight-kit';
import { TrendChart } from '@/components/trend-chart';
import { BriefFreshness } from '@/components/brief-freshness';
import { EventCard } from '@/components/event-card';
import { getT } from '@/lib/i18n';
import { chartEvents } from '@/lib/calendar';
import { requestScope } from '@/lib/intelligence-context';
import { intelligenceHref, type IntelligenceParams } from '@/lib/intelligence-scope';
import { isOne8Project, one8CoverageSplit, one8LeadLabels } from '@/lib/one8-coverage';
import { brandSnapshot, highlights, netSentiment, rateable } from '@/lib/portfolio';
import { topicPostsHref } from '@/lib/agilitas-evidence';
import { agilitasDayCount } from '@/lib/agilitas-scope';
import { getAgilitasScope } from '@/lib/agilitas-scope-server';
import { sourceLabel } from '@/lib/source-label';
import { themeLabel } from '@/lib/themes';
import { trendPoints } from '@/lib/trend';


const youtubeWhy = 'YouTube has not been searched for enough of the previous period yet, so a comparison would mislead.';

export default async function DashboardPage({ searchParams }: { searchParams: Promise<IntelligenceParams> }) {
  const t = await getT();
  const project = await getCurrentProject();
  if (!project) return (
    <section className="panel p-6">
      <PageHeader title={process.env.AGILITAS_ORGANIZATION_NAME?.trim() || APP_NAME} subtitle="Set up a brand or topic to start collecting coverage." />
      <Link href="/settings?p=new&type=listening" className="inline-flex rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-slate-950">
        Create your first listening project
      </Link>
    </section>
  );
  const one8 = isOne8Project(project);
  const [params, global] = await Promise.all([searchParams, getAgilitasScope()]);
  const scope = await requestScope(params);
  const coverageDays = agilitasDayCount(scope);
  const [brand, trends, split, events, [latestBrief]] = await Promise.all([
    brandSnapshot(project, scope, 6),
    one8 || global ? [] : getTrends(project.id),
    one8 ? one8CoverageSplit(project.id, new Date(scope.from)) : null,
    project.mode === 'upload' ? [] : getBrandEvents(project.id, { days: coverageDays }),
    briefList(project.id),
  ]);
  if (!brand) return <EmptyState message="Sign in to see this brand." />;
  const coverageTotal = split ? split.kohli + split.brand + split.unclear : 0;
  const evidence = (filters: Record<string, string | undefined> = {}) => intelligenceHref('/intelligence/evidence', brand.scope, filters);
  const accounts = intelligenceHref('/social-accounts', brand.scope);
  const chartMarks = await chartEvents(project.id, scope, evidence);
  const handleHref = (key: string) => `${intelligenceHref('/social-accounts', brand.scope, { handle: key, market: 'all', basis: undefined })}#account-detail`;
  const points = trendPoints(scope, sideKeys.map((side) => ({ key: side, compared: side !== 'video' || brand.videoBaseline, rows: brand.slots.filter(({ kind }) => kind === side),
    href: (evidenceFrom, evidenceTo) => evidence({ kind: side, evidenceFrom, evidenceTo }) })));
  const namedThemes = brand.themes.filter(({ label }) => label !== 'other').slice(0, 8);

  return (
    <>
      <PageHeader
        title={brand.name}
        subtitle={`${project.mode === 'upload' ? 'Imported data' : 'PR and social'} · ${scope.start} to ${scope.end} IST. Click any number to see its sources.`}
      />

      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatLink label="News articles (PR)" color={sideColors.article} value={fmt(brand.article.items)} href={evidence({ kind: 'article' })}
          note={<Delta current={brand.article.items} previous={brand.article.previous} baseline={brand.baseline} />} />
        <StatLink label="Social posts" color={sideColors.post} value={fmt(brand.post.items)} href={evidence({ kind: 'post' })}
          note={<Delta current={brand.post.items} previous={brand.post.previous} baseline={brand.baseline} />} />
        <StatLink label="YouTube videos" color={sideColors.video} value={fmt(brand.video.items)} href={evidence({ kind: 'video' })}
          note={<Delta current={brand.video.items} previous={brand.video.previous} baseline={brand.videoBaseline} why={youtubeWhy} />} />
        <StatLink label="Community items" color={sideColors.audience} value={fmt(brand.audience.items)} href={evidence({ kind: 'audience' })} note="Instagram comments, replies, mentions" />
        <StatLink label="Net sentiment" value={signed(netSentiment(brand.all))} href={evidence({ metric: 'sentiment' })}
          note={`${fmt(rateable(brand.all) - brand.all.unclassified)} of ${fmt(rateable(brand.all))} items classified${brand.videoWithheld ? '. YouTube left out' : ''}`} />
        <StatLink label="Interactions on posts" value={fmt(brand.post.interactions)} href={evidence({ kind: 'post', metric: 'interactions' })} note="Reported likes, comments, shares" />
      </div>
      <Highlights items={highlights(brand, { evidence, accounts: `${accounts}#add-account` }, themeLabel)} />

      <div className="mb-5"><TrendChart title={scope.start === scope.end ? 'Activity by hour' : 'Activity by day'} points={points}
        series={sideKeys.map((side) => ({ key: side, label: sideLabels[side], color: sideColors[side] }))}
        comparison={brand.baseline ? `${scope.previousStart} to ${scope.previousEnd}` : null} events={chartMarks} /></div>

      <div className="mb-5 grid gap-5 lg:grid-cols-2 xl:grid-cols-3">
        {([['article', 'News coverage', brand.articles, 'No articles in this period.'], ['post', 'Social conversation', brand.posts, 'No posts in this period.']] as const).map(([side, title, rows, empty]) =>
          <Section key={side} title={title} action={<Link href={evidence({ kind: side })} className={link}>All {fmt(brand[side].items)}</Link>}>
            <ToneBar tally={brand[side]} label={title} legend href={(sentiment) => evidence({ kind: side, sentiment })} />
            <div className="my-3 flex flex-wrap gap-1.5 text-xs">
              {side === 'article' ? brand.publications.slice(0, 6).map(({ label, items }) => <Chip key={label} label={label} value={items} href={evidence({ kind: side, community: label })} />)
                : brand.sources.filter(({ post }) => post.items).slice(0, 6).map(({ label, post }) => <Chip key={label} label={sourceLabel(label)} value={post.items} href={evidence({ kind: side, source: label })} />)}
            </div>
            <EvidenceList rows={rows} empty={empty} />
          </Section>)}
        <Section title="YouTube videos" className="lg:col-span-2 xl:col-span-1" action={<Link href={evidence({ kind: 'video' })} className={link}>All {fmt(brand.video.items)}</Link>}>
          {brand.videoWithheld ? <YoutubeLocked what="Sentiment, themes and total views" /> : <ToneBar tally={brand.video} label="YouTube videos" legend href={(sentiment) => evidence({ kind: 'video', sentiment })} />}
          <div className="my-3 flex flex-wrap gap-1.5 text-xs">
            <Link href={intelligenceHref('/youtube', brand.scope)} className={`rounded-full bg-white/5 px-2.5 py-1 ${link}`}>Videos and channels</Link>
            <Link href={intelligenceHref('/youtube/geography', brand.scope)} className={`rounded-full bg-white/5 px-2.5 py-1 ${link}`}>Where they come from</Link>
          </div>
          <EvidenceList rows={brand.videos} empty="No videos in this period." />
        </Section>
      </div>

      <Section className="mb-5" title="Themes" note="What people talk about, where, and how it lands" action={<Link href={intelligenceHref('/themes', brand.scope)} className={link}>All themes and topics</Link>}>
        {namedThemes.length ? <ThemeTable themes={namedThemes} evidence={evidence} /> : <p className="text-sm text-slate-400">No themes yet. They appear once items are classified.</p>}
      </Section>

      <Section className="mb-5" title="Owned handles" note={scope.market ? 'The market filter does not apply here.' : undefined} action={<Link href={accounts} className={link}>Manage handles</Link>}>
        {brand.handles.length ? <HandleTable handles={brand.handles} detail={({ key }) => handleHref(key)} tone={(handle, sentiment) => evidence({ account: handle.identifier, sentiment, market: 'all', basis: undefined })} />
          : <p className="text-sm text-slate-400">No handles are connected for {brand.name}. <Link href={`${accounts}#add-account`} className={link}>Connect one</Link></p>}
      </Section>

      {split && (
        <section className="panel mb-5 px-5 py-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-base font-semibold">Who leads one8 coverage?</h2>
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <span>{fmtNum(coverageTotal)} {coverageTotal === 1 ? 'article' : 'articles'}</span>
            </div>
          </div>
          <div className="mt-3 grid gap-2 sm:grid-cols-3">
            {(['kohli', 'brand', 'unclear'] as const).map((lead) => (
              <Link key={lead} href={`/listening?coverage=${lead}&giorni=${coverageDays}`}
                className="rounded-lg border border-[var(--border)] p-3 hover:bg-white/5">
                <span className="block text-xs text-slate-400">{one8LeadLabels[lead]}</span>
                <span className="text-xl font-semibold">{coverageTotal ? `${(100 * split[lead] / coverageTotal).toFixed(1)}%` : '—'}</span>
                <span className="ml-2 text-xs text-slate-400">{fmtNum(split[lead])} {split[lead] === 1 ? 'article' : 'articles'}</span>
              </Link>
            ))}
          </div>
          <p className="mt-3 text-xs text-slate-400">Headline-based estimate across collected articles. Shared or unclear emphasis has its own category. Multiple outlets may cover the same story.</p>
        </section>
      )}

      {project.mode !== 'upload' && (
        <section className="mb-5">
          <div className="mb-2 flex items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-300">Events & launches</h2>
            <Link href={`/listening?coverage=events&giorni=${coverageDays}`} className="text-xs text-sky-400 hover:text-sky-300">See all {fmtNum(events.length)} events →</Link>
          </div>
          <div className="grid gap-2 md:grid-cols-2">
            {events.length ? events.slice(0, 4).map((event) => <EventCard key={event.id} event={event} />)
              : <EmptyState message={`No event coverage found in the past ${coverageDays} days.`} />}
          </div>
        </section>
      )}

      {project.mode === 'upload' && (
        <div className="mb-5 flex flex-wrap items-center gap-3 rounded-lg border border-sky-500/25 bg-sky-500/[0.05] px-4 py-3">
          <span className="flex items-center gap-1.5 text-sm font-medium text-sky-200"><UploadCloud className="size-4" /> Import project</span>
          <span className="text-xs text-slate-400">— add more rows anytime from an Excel/CSV file.</span>
          <Link href={`/import?project=${project.id}`}
            className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 text-sm font-medium text-slate-950 hover:bg-sky-400">
            <UploadCloud className="size-3.5" /> Import a file
          </Link>
        </div>
      )}

      {trends.length > 0 && (
        <section className="panel mb-5 border-orange-500/30 px-5 py-4">
          <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-orange-300">
            <Flame className="size-4" /> Emerging trends in the last 24 hours
          </h2>
          <div className="flex flex-col gap-2">
            {trends.map((t) => (
              <div key={t.id} className="flex flex-wrap items-baseline gap-2 text-sm">
                <span className="rounded-full bg-orange-500/15 px-2.5 py-0.5 text-xs font-bold text-orange-300">
                  ×{t.score.toFixed(1)}
                </span>
                <Link href={topicPostsHref(t.topic, { days: 1 })} className="font-semibold hover:text-sky-300">{t.topic}</Link>
                <span className="text-xs text-slate-500">
                  {t.n24} mentions in 24h (norm {t.baseline.toFixed(1)}/day)
                </span>
                {t.explanation && <span className="w-full text-xs text-slate-400 sm:w-auto">— {t.explanation}</span>}
              </div>
            ))}
          </div>
        </section>
      )}

      <section>
        <div className="mb-2 flex items-baseline justify-between">
          <h2 className="font-semibold">{t('dash.latestBrief', 'Latest brief')}</h2>
          <Link href="/brief" className={`text-sm ${link}`}>Archive</Link>
        </div>
        <BriefFreshness latestDate={latestBrief?.briefDate ?? null} />
        {latestBrief ? <details className="panel px-5 py-4">
          <summary className="cursor-pointer text-sm text-slate-300">{new Date(latestBrief.briefDate).toLocaleDateString('en-US', { dateStyle: 'full' })}</summary>
          <div className="brief-md mt-2 text-sm text-slate-300" dangerouslySetInnerHTML={{ __html: marked.parse(latestBrief.content) as string }} />
        </details> : <EmptyState message="No daily brief falls in this period." />}
      </section>
    </>
  );
}

function Chip({ label, value, href }: { label: string; value: number; href: string }) {
  return <Link href={href} className="rounded-full bg-white/5 px-2.5 py-1 text-slate-200 hover:bg-sky-500/15 hover:text-sky-200">{label} <span className="tabular-nums text-slate-400">{fmt(value)}</span></Link>;
}
