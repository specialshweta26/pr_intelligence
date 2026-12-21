import Link from 'next/link';
import { and, eq, inArray } from 'drizzle-orm';
import { Count, Section, StatLink, ToneBar } from '@/components/insight-kit';
import { TrendChart } from '@/components/trend-chart';
import { EmptyState, PageHeader } from '@/components/ui';
import { agilitasDayCount } from '@/lib/agilitas-scope';
import { getAgilitasScope } from '@/lib/agilitas-scope-server';
import { brandName } from '@/lib/brand-name';
import { getCurrentProject, getProjects } from '@/lib/data';
import { getDb } from '@/lib/db';
import { youtubeBrandSettings, youtubeKeywordGroups } from '@/lib/db/schema';
import { intelligenceScope } from '@/lib/intelligence-scope';
import { brandsBySegment, geography, topBySegment } from '@/lib/youtube/geo-report';
import { INDIA_SEGMENTS, nameOf, SEGMENTS, STATUSES, type GeoStatus, type Segment } from '@/lib/youtube/geography';
import { coverage, type VideoFilters } from '@/lib/youtube/report';
import { youtubeSettings } from '@/lib/youtube/settings';
import { addDays, istDay } from '@/lib/youtube/windows';
import { Attribution, dayName, full, stamp, YoutubeTabs } from '../parts';

export const metadata = { title: 'YouTube geography' };
export const dynamic = 'force-dynamic';

const COLORS = { in: '#d95926', other: '#3987e5', unknown: '#94a3b8', conflict: '#c98500' } as const;
/** The filter choice that lists a segment's videos. */
const CHOICE: Record<Segment, string> = { declared: 'declared', inferred: 'inferred', targeting: 'targeting', aimed: 'aimed', international: 'other', conflict: 'conflict', unknown: 'unknown' };
const colorOf = (segment: Segment) => INDIA_SEGMENTS.includes(segment) ? COLORS.in : segment === 'international' ? COLORS.other : COLORS[segment as 'unknown' | 'conflict'];
const order = Object.keys(SEGMENTS) as Segment[];
const share = (part: number, all: number) => all ? `${Math.round(100 * part / all)}%` : '—';
const link = 'text-slate-200 hover:text-sky-300 hover:underline';

export default async function YoutubeGeographyPage() {
  const [project, given, settings, projects] = await Promise.all([getCurrentProject(), getAgilitasScope(), youtubeSettings(), getProjects()]);
  if (!project) return <EmptyState message="Select a brand to see where its YouTube videos come from." />;
  const scope = given ?? intelligenceScope({});
  const approved = settings.derivedAnalysisApproved;
  // This page compares every geography, so the geography filter does not narrow it.
  const filters: VideoFilters = { from: new Date(scope.from), to: new Date(scope.to), by: 'published' };
  const db = await getDb();
  const [groups, active] = await Promise.all([
    db.select({ terms: youtubeKeywordGroups.terms, kind: youtubeKeywordGroups.kind }).from(youtubeKeywordGroups).where(eq(youtubeKeywordGroups.projectId, project.id)),
    projects.length ? db.select({ id: youtubeBrandSettings.projectId }).from(youtubeBrandSettings).where(and(eq(youtubeBrandSettings.active, true), inArray(youtubeBrandSettings.projectId, projects.map(({ id }) => id)))) : [],
  ]);
  const own = groups.filter(({ kind }) => ['brand', 'recognise', 'hashtag'].includes(kind)).flatMap(({ terms }) => terms.map((term) => term.replace(/^#/, '')));
  const earlier = { from: new Date(scope.previousFrom), to: filters.from };
  const dayCount = agilitasDayCount(scope);
  const earlierDays = Array.from({ length: dayCount }, (_, i) => addDays(scope.previousStart, i));
  const [data, top, brands, searched] = await Promise.all([
    geography(project.id, filters, earlier, approved, own), topBySegment(project.id, filters), brandsBySegment(active.map(({ id }) => id), filters), coverage([project.id], earlierDays, settings.termsPerSearch),
  ]);
  const count = (list: Segment[]) => list.reduce((all, key) => all + (data.segments[key] ?? 0), 0);
  const india = count(INDIA_SEGMENTS);
  const videos = (market: string, more: Record<string, string> = {}) => `/youtube?${new URLSearchParams({ rs: '1', brand: String(project.id), period: scope.period, ...(scope.period === 'custom' ? { start: scope.start, end: scope.end } : {}), market, ...more })}#videos`;
  const today = istDay(new Date());
  const lines = [['in', 'India-relevant', INDIA_SEGMENTS], ['other', 'International', ['international']], ['unknown', 'Unknown', ['unknown']], ['conflict', 'Conflicting', ['conflict']]] as [keyof typeof COLORS, string, Segment[]][];
  const points = Array.from({ length: dayCount }, (_, i) => addDays(scope.start, i)).filter((day) => day <= today).map((day) => ({
    key: day, label: dayName(day), title: dayName(day),
    values: Object.fromEntries(lines.map(([key, , list]) => [key, { items: data.days.filter((row) => row.day === day && list.includes(row.segment)).reduce((all, row) => all + row.n, 0), previous: 0, net: null, interactions: null }])),
    hrefs: Object.fromEntries(lines.map(([key]) => [key, `/youtube?${new URLSearchParams({ rs: '1', brand: String(project.id), period: 'custom', start: day, end: day, market: key })}#videos`])),
  }));

  const topicCounts = (rows: typeof data.topics, list?: Segment[]) => { const map = new Map<string, number>(); for (const row of rows) if (!list || list.includes(row.segment)) map.set(row.topic, (map.get(row.topic) ?? 0) + row.n); return map; };
  const allTopics = [...topicCounts(data.topics)].toSorted((a, b) => b[1] - a[1]).slice(0, 15);
  const [indiaTopics, abroadTopics, indiaBefore] = [topicCounts(data.topics, INDIA_SEGMENTS), topicCounts(data.topics, ['international']), topicCounts(data.before, INDIA_SEGMENTS)];
  // Growth means something only when the days before were searched as well.
  const before = [...searched.get(project.id)?.values() ?? []].filter((state) => ['done', 'recheck'].includes(state)).length;
  const comparable = before >= dayCount * 0.9;
  const emerging = [...indiaTopics].filter(([topic, now]) => now >= 3 && now >= 2 * (indiaBefore.get(topic) ?? 0)).toSorted((a, b) => (b[1] - (indiaBefore.get(b[0]) ?? 0)) - (a[1] - (indiaBefore.get(a[0]) ?? 0))).slice(0, 12);

  const creators = (list: Segment[]) => data.channels.filter(({ segment, channelId }) => channelId && list.includes(segment)).slice(0, 8);
  const places = ([['Indian channels', ['declared', 'inferred']], ['International creators targeting India', ['targeting']], ['India-focused, country unknown', ['aimed']], ['International', ['international']], ['Unknown', ['unknown']]] as [string, Segment[]][]).filter(([, list]) => creators(list).length);
  const brandRows = active.map(({ id }) => ({ id, name: brandName(projects.find((entry) => entry.id === id)?.name ?? ''), rows: brands.filter((row) => row.projectId === id) })).filter(({ rows }) => rows.length);
  const brandTotal = (list: Segment[]) => brands.filter(({ segment }) => list.includes(segment)).reduce((all, { n }) => all + n, 0);
  const locked = <p className="text-sm text-slate-400">Switched off. YouTube’s developer policies (III.E.2.a and III.E.4.h) do not allow totals across unrelated channels, or new scores made from its data, without its approval. Once you have it, record it in <Link href="/youtube/setup" className="text-sky-300 hover:underline">Setup</Link> and this fills in.</p>;

  return <div className="space-y-5">
    <div><PageHeader title="YouTube geography" subtitle={`Where the videos about ${project.name} come from and who they are for. Published ${dayName(scope.start)} to ${dayName(scope.end)}, IST.`} /><YoutubeTabs here="/youtube/geography" /></div>
    {!data.total ? <EmptyState message="No relevant videos were published in these dates, or none has been collected yet." /> : <>
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatLink label="Relevant videos" value={full(data.total)} href={videos('all')} note="every geography" />
        <StatLink label="India-relevant" color={COLORS.in} value={full(india)} href={videos('in')} note={`${share(india, data.total)} of relevant videos`} />
        {(['declared', 'inferred', 'targeting', 'aimed', 'international', 'conflict', 'unknown'] as Segment[]).map((key) => <StatLink key={key} label={SEGMENTS[key]} color={colorOf(key)} value={full(data.segments[key] ?? 0)} href={videos(CHOICE[key])} note={share(data.segments[key] ?? 0, data.total)} />)}
        <StatLink label="Unique creators" value={full(data.creators)} href="#creators" note="channels with a relevant video" />
        <StatLink label="Observed views" value={data.totals ? full(data.totals.views) : 'Off'} href={data.totals ? videos('all', { order: 'views' }) : undefined} note={data.totals ? 'from every country: YouTube does not say how many are from India' : 'needs YouTube’s approval'} />
        <StatLink label="Observed likes and comments" value={data.totals ? full((data.totals.likes ?? 0) + (data.totals.comments ?? 0)) : 'Off'} href={data.totals ? videos('all') : undefined} note={data.totals ? 'where the uploader shows them' : 'needs YouTube’s approval'} />
      </section>
      <p className="text-xs text-slate-500">The seven groups add up to the total: each video is in one. The first four are India-relevant. Counts use the day a video was published; its views and likes are the figures on the day they were last read{data.totals?.from && data.totals.to ? `, ${stamp.format(new Date(data.totals.from))} to ${stamp.format(new Date(data.totals.to))}` : ', shown beside each video'}.</p>

      <TrendChart title="Videos published per day" points={points} metrics={['items']} labels={{ items: 'Videos' }} hint="Click any point to list its videos." series={lines.map(([key, label]) => ({ key, label, color: COLORS[key] }))} />

      <div className="grid gap-5 xl:grid-cols-2">
        <Section title="Brands by geography" note="Share of videos within each column. A video about two brands counts for both.">
          <div className="overflow-x-auto"><table className="w-full min-w-[480px] text-sm"><thead className="border-b border-white/10 text-xs text-slate-400"><tr><th className="py-2 text-left font-medium">Brand</th>{lines.map(([key, label]) => <th key={key} className="px-2 text-right font-medium">{label}</th>)}</tr></thead>
            <tbody className="divide-y divide-white/5">{brandRows.map(({ id, name, rows }) => <tr key={id}><th className="py-2 text-left font-medium"><Link className={link} href={`/youtube/geography?rs=1&brand=${id}&period=${scope.period}${scope.period === 'custom' ? `&start=${scope.start}&end=${scope.end}` : ''}`}>{name}</Link></th>
              {lines.map(([key, label, list]) => { const items = rows.filter(({ segment }) => list.includes(segment)).reduce((all, { n }) => all + n, 0);
                return <td key={key} className="px-2 text-right"><Count value={items} href={videos(key).replace(`brand=${project.id}`, `brand=${id}`)} label={`${name} videos, ${label}`} /> <span className="text-xs text-slate-500">{share(items, brandTotal(list))}</span></td>; })}</tr>)}</tbody></table></div>
        </Section>
        <Section title="Sentiment by geography">
          {data.tones ? <ul className="space-y-3">{lines.map(([key, label, list]) => { const of = (tone: string) => data.tones!.filter((row) => list.includes(row.segment) && row.sentiment === tone).reduce((all, row) => all + row.n, 0);
            return <li key={key}><p className="mb-1 text-xs text-slate-400">{label}</p><ToneBar legend label={label} tally={{ positive: of('positive'), neutral: of('neutral'), mixed: of('mixed'), negative: of('negative'), unclassified: of('unclassified') }} href={(sentiment) => videos(key, sentiment === 'unclassified' ? {} : { sentiment })} /></li>; })}</ul> : locked}
        </Section>
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        <Section title="Topics" note="Tags and hashtags the uploaders used, without the brand’s own name. Counts are videos.">
          {allTopics.length ? <table className="w-full text-sm"><thead className="border-b border-white/10 text-xs text-slate-400"><tr><th className="py-2 text-left font-medium">Topic</th><th className="px-2 text-right font-medium">All</th><th className="px-2 text-right font-medium">India</th><th className="px-2 text-right font-medium">International</th></tr></thead>
            <tbody className="divide-y divide-white/5">{allTopics.map(([topic, n]) => <tr key={topic}><th className="max-w-52 truncate py-1.5 text-left font-normal text-slate-200">{topic}</th>
              {([['all', n], ['in', indiaTopics.get(topic) ?? 0], ['other', abroadTopics.get(topic) ?? 0]] as [string, number][]).map(([market, value]) => <td key={market} className="px-2 text-right"><Count value={value} href={videos(market, { topic })} label={`videos tagged ${topic}`} /></td>)}</tr>)}</tbody></table> : <p className="text-sm text-slate-400">No tags in these videos.</p>}
        </Section>
        <Section title="Emerging topics in India" note={`At least 3 India-relevant videos, and twice as many as in the ${dayCount === 1 ? 'day' : `${dayCount} days`} before.`}>
          {!comparable ? <p className="text-sm text-slate-400">Not shown yet: only {before} of the {dayCount} earlier days have been searched, so every topic would look new. It appears as the <Link href="/youtube/health" className="text-sky-300 hover:underline">backfill</Link> reaches them, or for a shorter period.</p>
            : emerging.length ? <ul className="divide-y divide-white/5 text-sm">{emerging.map(([topic, now]) => <li key={topic} className="flex justify-between gap-3 py-1.5"><Link className={`truncate ${link}`} href={videos('in', { topic })}>{topic}</Link><span className="shrink-0 text-slate-400">{now} videos, {indiaBefore.get(topic) ?? 0} before</span></li>)}</ul> : <p className="text-sm text-slate-400">None in this period.</p>}
        </Section>
      </div>

      <div id="creators"><Section title="Top creators by geography" note="Channels with the most relevant videos. Open one to see why it is placed there.">
        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">{places.map(([title, list]) => <div key={title} className="min-w-0"><h3 className="mb-1 text-xs font-semibold text-slate-300">{title}</h3>
          <ul className="space-y-1 text-sm">{creators(list).map((row) => <li key={`${row.channelId}${row.segment}`} className="flex justify-between gap-3"><Link className={`truncate ${link}`} href={`/youtube/channel/${row.channelId}`} title={row.status ? `${STATUSES[row.status as GeoStatus]}${row.country ? `, ${nameOf(row.country)}` : ''}` : undefined}>{row.title ?? 'Unknown channel'}</Link>
            <Count value={row.n} href={videos(CHOICE[row.segment], { channel: row.channelId! })} label={`videos by ${row.title}`} /></li>)}</ul></div>)}</div></Section></div>

      <Section title="Most viewed videos by geography" note="Each video’s own YouTube figure, from every country. YouTube does not share where the viewers of other people’s videos are.">
        <div className="grid gap-5 md:grid-cols-2">{order.filter((key) => data.segments[key]).map((key) => <div key={key} className="min-w-0"><h3 className="mb-1 text-xs font-semibold text-slate-300">{SEGMENTS[key]}</h3>
          <ol className="space-y-1 text-sm">{top.filter((row) => row.segment === key).map((row) => <li key={row.videoId} className="flex justify-between gap-3"><Link className={`truncate ${link}`} href={`/youtube?video=${row.videoId}`}>{row.title}</Link><span className="shrink-0 text-slate-400" title={`Read ${stamp.format(row.readAt)}`}>{full(row.views)}</span></li>)}</ol></div>)}</div></Section>

      <Section title="Countries the channels state or show" note="A channel’s stated country is its own word; YouTube does not check it.">
        <ul className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2 xl:grid-cols-4">{data.countries.slice(0, 24).map(({ country, n, channels }) => <li key={country} className="flex justify-between gap-3"><span className="text-slate-300">{country === 'unknown' ? 'Unknown' : nameOf(country)}</span><span className="text-slate-400"><Count value={n} href={videos('all', { country })} label={`videos from ${country}`} /> · {full(channels)} {channels === 1 ? 'channel' : 'channels'}</span></li>)}</ul></Section>
    </>}

    <Section title="How geography is worked out">
      <ul className="list-disc space-y-1 pl-5 text-sm text-slate-300">
        <li><b>Channel country</b>: what the channel states. If it states none, places and contact details on its own page.</li>
        <li><b>Who the content is for</b>: Indian places, rupee prices, shops, launches and audience words in the title, tags and description. A language counts a little, never enough alone. The channel’s country is not used here.</li>
        <li><b>Being watchable in India</b> is stored apart and proves neither. Names, looks and accents are never used.</li>
        <li>Too little evidence stays unknown. A person’s correction is kept and logged. Words and weights are in <Link href="/youtube/setup#geography" className="text-sky-300 hover:underline">Setup</Link>.</li>
      </ul>
    </Section>
    <Attribution />
  </div>;
}
