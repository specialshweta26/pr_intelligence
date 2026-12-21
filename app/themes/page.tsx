import Link from 'next/link';
import { EmptyState, PageHeader } from '@/components/ui';
import { Section, ThemeTable, ToneBar, Count, fmt, link, sideKeys, sideLabels, signed, YoutubeLocked } from '@/components/insight-kit';
import { TrendChart } from '@/components/trend-chart';
import { getCurrentProject } from '@/lib/data';
import { chartEvents } from '@/lib/calendar';
import { requestScope } from '@/lib/intelligence-context';
import { intelligenceHref, type IntelligenceParams } from '@/lib/intelligence-scope';
import { uploaderTags } from '@/lib/youtube/report';
import { brandSnapshot, netSentiment, rateable } from '@/lib/portfolio';
import { sourceLabel } from '@/lib/source-label';
import { trendPoints } from '@/lib/trend';

export const metadata = { title: 'Themes & sentiment' };
const toneColors = { positive: '#34d399', neutral: '#94a3b8', negative: '#f87171' } as const;

export default async function ThemesPage({ searchParams }: { searchParams: Promise<IntelligenceParams> }) {
  const [project, scope] = await Promise.all([getCurrentProject(), searchParams.then(requestScope)]);
  const brand = project && await brandSnapshot(project, scope, 1);
  if (!brand) return <EmptyState message="Select a brand to see its themes." />;
  const evidence = (filters: Record<string, string | undefined> = {}) => intelligenceHref('/intelligence/evidence', brand.scope, filters);
  const page = (kind?: string) => intelligenceHref('/themes', brand.scope, { kind });
  const tones = Object.keys(toneColors) as (keyof typeof toneColors)[];
  // Present each sentiment as its own series by moving its count into the volume field.
  const points = trendPoints(scope, tones.map((tone) => ({ key: tone,
    rows: brand.slots.map((row) => ({ ...row, items: row[tone], previous: 0 })),
    href: (evidenceFrom, evidenceTo) => evidence({ sentiment: tone, evidenceFrom, evidenceTo }) })));

  const withheld = brand.videoWithheld;
  const onlyVideos = withheld && scope.kind === 'video';
  const [events, tags] = await Promise.all([chartEvents(project.id, scope, evidence),
    brand.video.items ? uploaderTags(project.id, { from: new Date(scope.from), to: new Date(scope.to), by: 'published', market: brand.scope.market }) : []]);

  return <>
    <PageHeader title="Themes & sentiment" subtitle={`${brand.name} · ${scope.start} to ${scope.end} IST. Similar topics are grouped, so “investment” and “investments” count together.`} />
    <nav aria-label="Content type" className="mb-4 flex flex-wrap gap-1">
      {[undefined, ...sideKeys].map((kind) => <Link key={kind ?? 'all'} href={page(kind)} aria-current={scope.kind === kind ? 'page' : undefined}
        className={`rounded-lg px-3 py-1.5 text-sm ${scope.kind === kind ? 'bg-sky-500/20 text-sky-200' : 'text-slate-400 hover:bg-white/5'}`}>{kind ? sideLabels[kind] : 'All content'}</Link>)}
    </nav>
    {withheld && <div className="mb-5"><YoutubeLocked /></div>}
    {!onlyVideos && <div className="mb-5"><TrendChart title="Sentiment over time" points={points} metrics={['items']} events={events}
      series={tones.map((tone) => ({ key: tone, label: tone[0].toUpperCase() + tone.slice(1), color: toneColors[tone] }))} /></div>}
    {!onlyVideos && <Section className="mb-5" title="Themes" note={`${fmt(rateable(brand.all))} items${withheld ? ' without YouTube' : ''}, ${fmt(brand.all.unclassified)} not classified yet. An item can belong to several themes.`}>
      {brand.themes.length ? <ThemeTable themes={brand.themes} evidence={evidence} rowExtra={(theme) => {
        const topics = brand.topics.filter(({ detail }) => detail === theme.label);
        const sources = new Map<string, number>();
        for (const row of brand.themeSources) if (row.label === theme.label && row.items) sources.set(row.detail!, (sources.get(row.detail!) ?? 0) + Number(row.items));
        return <details className="mt-1 text-xs font-normal text-slate-400"><summary className="cursor-pointer hover:text-slate-200">{topics.length} topics, {sources.size} sources</summary>
          <p className="mb-1 mt-2">Topics</p>
          <div className="flex max-w-xl flex-wrap gap-1">{topics.slice(0, 40).map((topic) => <Link key={topic.label} href={evidence({ topic: topic.label })}
            className="rounded bg-white/5 px-2 py-0.5 text-slate-300 hover:text-sky-300">{topic.label} {fmt(topic.items)}</Link>)}</div>
          <p className="mb-1 mt-2">Sources</p>
          <div className="flex max-w-xl flex-wrap gap-1 pb-1">{[...sources].sort((a, b) => b[1] - a[1]).map(([source, n]) => <Link key={source} href={evidence({ theme: theme.label, source })}
            className="rounded bg-white/5 px-2 py-0.5 text-slate-300 hover:text-sky-300">{sourceLabel(source)} {fmt(n)}</Link>)}</div>
        </details>;
      }} /> : <p className="text-sm text-slate-400">No themes in this period.</p>}
    </Section>}
    {tags.length > 0 && <Section className="mb-5" title="YouTube tags and hashtags" note="Words the uploaders put on their own videos. They are not themes chosen by AI, and one video can have many." action={<Link href={intelligenceHref('/youtube', brand.scope, { kind: undefined })} className={link}>All videos</Link>}>
      <div className="flex flex-wrap gap-1 text-xs">{tags.map(({ topic, n }) => <Link key={topic} href={`${intelligenceHref('/youtube', brand.scope, { kind: undefined, theme: undefined, sentiment: undefined, q: undefined, topic })}#videos`}
        className="rounded bg-white/5 px-2 py-0.5 text-slate-300 hover:text-sky-300">{topic} {fmt(n)}</Link>)}</div>
    </Section>}
    <Section title="Sentiment by source" action={<Link href={evidence()} className={link}>All evidence</Link>}>
      <table className="w-full text-sm"><thead className="border-b border-white/10 text-xs text-slate-400"><tr>
        <th scope="col" className="py-2 text-left font-medium">Source</th><th scope="col" className="px-3 text-right font-medium">Items</th>
        <th scope="col" className="w-1/2 px-3 text-left font-medium">Sentiment</th><th scope="col" className="text-right font-medium">Net</th></tr></thead>
        <tbody className="divide-y divide-white/5">{brand.sources.map((source) => <tr key={source.label}>
          <th scope="row" className="py-2 text-left font-normal"><Link href={evidence({ source: source.label })} className={link}>{sourceLabel(source.label)}</Link></th>
          <td className="px-3 text-right"><Count value={source.items} href={evidence({ source: source.label })} label={`${sourceLabel(source.label)} items`} /></td>
          <td className="px-3"><ToneBar tally={source} label={sourceLabel(source.label)} href={(sentiment) => evidence({ source: source.label, sentiment })} /></td>
          <td className="text-right tabular-nums">{signed(netSentiment(source))}</td></tr>)}</tbody></table>
    </Section>
  </>;
}
