import Link from 'next/link';
import { EmptyState, PageHeader } from '@/components/ui';
import { Count, Delta, HandleTable, Section, StatLink, ToneBar, fmt, link, signed, YoutubeLocked } from '@/components/insight-kit';
import { SplitMatrix, SplitTable, tab } from '@/components/split-views';
import { TrendChart } from '@/components/trend-chart';
import { getCurrentUser } from '@/lib/auth';
import { brandName } from '@/lib/brand-name';
import { chartEvents } from '@/lib/calendar';
import { getCurrentProject } from '@/lib/data';
import { handleTrend } from '@/lib/handle-trend';
import { brandContext, requestScope } from '@/lib/intelligence-context';
import { baselines, getSplitPulse, type BrandPulseRow } from '@/lib/intelligence-query';
import { intelligenceHref, type IntelligenceParams } from '@/lib/intelligence-scope';
import { marketLabel } from '@/lib/markets';
import { brandSnapshot, netSentiment, rank, rateable, tally } from '@/lib/portfolio';
import { sourceLabel } from '@/lib/source-label';
import { themes } from '@/lib/themes';
import { trendPoints } from '@/lib/trend';

export const metadata = { title: 'Social channels' };
const palette = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#9085e9'];
// A channel keeps its colour when others appear or drop out.
const preferred: Record<string, string> = { instagram: '#d55181', youtube: '#d95926', bluesky: '#3987e5', x: '#3987e5', audience: '#199e70', linkedin_web: '#9085e9', linkedin: '#9085e9', lemmy: '#c98500', reddit: '#c98500' };
const tones = { positive: '#34d399', neutral: '#94a3b8', negative: '#f87171' } as const;
const channelOf = (row: BrandPulseRow) => row.kind === 'audience' ? 'audience' : row.detail ?? 'unknown';
const channelLabel = (id: string) => id === 'audience' ? 'Comments on own handles' : sourceLabel(id);
const channelFilter = (id: string) => id === 'audience' ? { kind: 'audience' } : { kind: id === 'youtube' ? 'video' : 'post', source: id };

export default async function ChannelsPage({ searchParams }: { searchParams: Promise<IntelligenceParams> }) {
  const [params, project, user] = await Promise.all([searchParams, getCurrentProject(), getCurrentUser()]);
  if (!project || !user) return <EmptyState message="Select a brand to see its social channels." />;
  const scope = { ...await requestScope(params), kind: undefined };
  const context = await brandContext(project, scope, user);
  const handleHref = (key: string) => `${intelligenceHref('/social-accounts', context.scope, { handle: key, market: undefined, source: '' })}#account-detail`;
  const [split, compared, handles, snapshot] = await Promise.all([
    getSplitPulse(context, 'platform'), baselines(context), handleTrend(project, scope, context.instagramAccounts, handleHref),
    brandSnapshot(project, { ...scope, market: undefined, basis: undefined, source: undefined }, 1),
  ]);
  const rows = split.filter(({ kind }) => kind !== 'article');
  const name = brandName(project.name);
  const section = (id: BrandPulseRow['section'], from = rows) => from.filter((row) => row.section === id);
  const channels = rank(section('side').map((row) => ({ ...row, label: channelOf(row) })));
  const chosen = typeof params.channel === 'string' && channels.some(({ label }) => label === params.channel) ? params.channel : undefined;
  const page = (channel?: string) => intelligenceHref('/channels', context.scope, { channel });
  const evidence = (filters: Record<string, string | undefined> = {}) => intelligenceHref('/intelligence/evidence', context.scope, filters);
  const current = chosen ? rows.filter((row) => channelOf(row) === chosen) : rows;
  const all = tally(section('side', current));
  // Rows that mix channels are compared only when YouTube's earlier days were searched too.
  const baseline = compared.base && (compared.video || !current.some(({ kind }) => kind === 'video'));
  // Evidence links hold one content type. Across channels, posts are the public conversation and comments are listed apart.
  const posts = tally(section('side', current).filter(({ kind }) => kind === 'post'));
  const comments = tally(section('side', current).filter(({ kind }) => kind === 'audience'));
  const videos = tally(section('side', current).filter(({ kind }) => kind === 'video'));
  const shownKind = chosen === 'audience' ? 'audience' : chosen === 'youtube' ? 'video' : 'post';
  const main = { post: posts, video: videos, audience: comments }[shownKind];
  const withheld = rateable(main) < main.items;
  const mainRows = current.filter(({ kind }) => kind === shownKind);
  const mainFilter = chosen ? channelFilter(chosen) : { kind: 'post' };
  const free = [...palette];
  const charted = (chosen ? channels.filter(({ label }) => label === chosen) : channels.slice(0, palette.length)).map(({ label }) => {
    const color = free.includes(preferred[label]) ? preferred[label] : free.find((hue) => !channels.some(({ label: other }) => other !== label && preferred[other] === hue)) ?? free[0];
    free.splice(free.indexOf(color), 1);
    return { key: label, label: channelLabel(label), color };
  });
  const events = await chartEvents(project.id, scope, (filters) => evidence({ ...mainFilter, ...filters }));
  const comparison = baseline ? `${scope.previousStart} to ${scope.previousEnd}` : null;
  const matrix = chosen ? channels.filter(({ label }) => label === chosen) : channels.slice(0, 6);
  const cell = (id: 'theme' | 'topic', value: string) => matrix.map(({ label }) =>
    rank(section(id).filter((row) => row.label === value && channelOf(row) === label))[0]);
  const themeRows = themes.map(({ id, label }) => ({ key: id, label, cells: cell('theme', id) })).filter(({ cells }) => cells.some(Boolean));
  const topicRows = rank(section('topic', current)).slice(0, 15).map(({ label }) => ({ key: label, label, cells: cell('topic', label) })).filter(({ cells }) => cells.some(Boolean));
  const people = (id: 'voice' | 'community') => {
    // The same name on two channels is two voices.
    const groups = new Map<string, BrandPulseRow[]>();
    for (const row of section(id, current).filter(({ kind }) => kind !== 'audience')) groups.set(`${row.detail}\n${row.label}`, [...groups.get(`${row.detail}\n${row.label}`) ?? [], row]);
    return [...groups.values()].map((entries) => ({ label: entries[0].label, source: entries[0].detail!, ...tally(entries) }))
      .filter(({ items }) => items > 0).sort((a, b) => b.items - a.items || (b.interactions ?? 0) - (a.interactions ?? 0)).slice(0, 12);
  };
  const voices = people('voice');
  const communities = people('community').filter(({ label, source }) => !voices.some((voice) => voice.label === label && voice.source === source) && source !== 'linkedin_web');

  return <>
    <PageHeader title="Social channels" subtitle={`${name} · ${scope.start} to ${scope.end} IST. Public posts about the brand, and comments on its own handles.`} />
    <nav aria-label="Channel" className="mb-4 flex flex-wrap gap-1">
      <Link href={page()} aria-current={chosen ? undefined : 'page'} className={tab(!chosen)}>All channels</Link>
      {channels.map(({ label, items }) => <Link key={label} href={page(label)} aria-current={chosen === label ? 'page' : undefined} className={tab(chosen === label)}>
        {channelLabel(label)} <span className="tabular-nums text-slate-400">{fmt(items)}</span></Link>)}
    </nav>
    {!all.items ? <div className="mb-5"><EmptyState message={`No social items${scope.market ? ` for ${marketLabel(scope.market)}` : ''} in this period.`} /></div> : <>
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {shownKind === 'post' && <StatLink label="Public posts" value={fmt(posts.items)} href={evidence({ ...mainFilter })} note={<Delta current={posts.items} previous={posts.previous} baseline={compared.base} />} />}
        {videos.items > 0 && <StatLink label="YouTube videos" value={fmt(videos.items)} href={evidence(channelFilter('youtube'))} note={<Delta current={videos.items} previous={videos.previous} baseline={compared.video} why="YouTube has not been searched for enough of the previous period yet, so a comparison would mislead." />} />}
        {comments.items > 0 && <StatLink label="Comments on own handles" value={fmt(comments.items)} href={evidence({ kind: 'audience' })} note={`Net ${signed(netSentiment(comments))}`} />}
        <StatLink label={shownKind === 'post' ? 'Net sentiment of posts' : 'Net sentiment'} value={signed(netSentiment(main))} href={evidence({ ...mainFilter, metric: 'sentiment' })} note={withheld ? 'Needs YouTube’s approval' : `${fmt(main.items - main.unclassified)} of ${fmt(main.items)} classified`} />
        {shownKind !== 'audience' && !withheld && <StatLink label={shownKind === 'video' ? 'Interactions on videos' : 'Interactions on posts'} value={fmt(main.interactions)} href={evidence({ ...mainFilter, metric: 'interactions' })} note="Reported likes, comments and shares" />}
      </div>

      <div className="mb-5"><TrendChart title={chosen ? `${channelLabel(chosen)} over time` : 'Channels over time'} series={charted} events={events} comparison={comparison}
        points={trendPoints(scope, charted.map(({ key }) => ({ key, rows: section('slot').filter((row) => channelOf(row) === key),
          href: (evidenceFrom, evidenceTo) => evidence({ ...channelFilter(key), evidenceFrom, evidenceTo }) })))} /></div>
      {withheld ? <div className="mb-5"><YoutubeLocked what="Sentiment, themes and total interactions" /></div> : <div className="mb-5"><TrendChart title={chosen ? `Sentiment on ${channelLabel(chosen)}` : 'Sentiment of public posts'} metrics={['items']}
        points={trendPoints(scope, (Object.keys(tones) as (keyof typeof tones)[]).map((tone) => ({ key: tone,
          rows: section('slot', mainRows).map((row) => ({ ...row, items: row[tone], previous: 0 })),
          href: (evidenceFrom, evidenceTo) => evidence({ ...mainFilter, sentiment: tone, evidenceFrom, evidenceTo }) })))}
        series={Object.entries(tones).map(([key, color]) => ({ key, label: key[0].toUpperCase() + key.slice(1), color }))} /></div>}

      {!chosen && <Section className="mb-5" title="Channel by channel" note="Open a channel for its own sentiment, topics and voices.">
        <SplitTable name="Channel" total={all.items} baseline={baseline} href={(id, filters) => evidence({ ...channelFilter(id), ...filters })}
          rows={channels.map((row) => ({ key: row.label, label: channelLabel(row.label), tally: row, labelHref: page(row.label),
            themes: rank(section('theme').filter((entry) => channelOf(entry) === row.label)).filter(({ label }) => label !== 'other').map(({ label, items }) => ({ id: label, items })) }))} />
      </Section>}

      {!withheld && <div className="mb-5 grid gap-5 2xl:grid-cols-2">
        <Section title={chosen ? 'Themes' : 'Themes by channel'} note="Darker cells are the main themes of that channel.">
          {themeRows.length ? <SplitMatrix name="Theme" columns={matrix.map(({ label }) => ({ key: label, label: channelLabel(label) }))} rows={themeRows} href={(theme, id) => evidence({ theme, ...channelFilter(id) })} />
            : <p className="text-sm text-slate-400">No themes yet. They appear once items are classified.</p>}
        </Section>
        <Section title={chosen ? 'Topics' : 'Topics by channel'} note={chosen ? 'The 15 most common topics.' : 'The 15 most common topics across all channels.'}>
          {topicRows.length ? <SplitMatrix name="Topic" columns={matrix.map(({ label }) => ({ key: label, label: channelLabel(label) }))} rows={topicRows} href={(topic, id) => evidence({ topic, ...channelFilter(id) })} />
            : <p className="text-sm text-slate-400">No topics yet. They appear once items are classified.</p>}
        </Section>
      </div>}

      {chosen !== 'audience' && <div className="mb-5 grid gap-5 2xl:grid-cols-2">
        <Section title="Who posts about the brand" note="Instagram does not share the author of hashtag posts, so those posts are not listed here.">
          <People rows={voices} name="Author" empty="No named authors in this selection." href={(row, sentiment) => evidence({ ...channelFilter(row.source), author: row.label, sentiment })} />
        </Section>
        <Section title="Hashtags and communities" note="Where the posts were found.">
          <People rows={communities} name="Hashtag or community" empty="No hashtags or communities in this selection." href={(row, sentiment) => evidence({ ...channelFilter(row.source), community: row.label, sentiment })} />
        </Section>
      </div>}
    </>}

    <Section className="mb-5" title="Own handles" note="Posts the brand published, with the latest counters. The market filter does not apply here." action={<Link href={intelligenceHref('/social-accounts', context.scope)} className={link}>Manage handles</Link>}>
      {snapshot?.handles.length ? <HandleTable handles={snapshot.handles} detail={({ key }) => handleHref(key)}
        tone={(handle, sentiment) => evidence({ account: handle.identifier, sentiment, market: 'all', source: '' })} />
        : <p className="text-sm text-slate-400">No handles are connected for {name}. <Link href={`${intelligenceHref('/social-accounts', context.scope)}#add-account`} className={link}>Connect one</Link></p>}
    </Section>
    {handles.points.length > 0 && <TrendChart title="Handles over time" metrics={['items', 'interactions', 'followers', 'net']}
      labels={{ items: 'Posts', followers: 'Followers', net: 'Comment sentiment' }} points={handles.points}
      hint="Interactions are shown on the day each post was published. Follower readings started when Agilitas Brand Intelligence first recorded them, one a day."
      series={handles.accounts.slice(0, palette.length).map(({ key, label }, index) => ({ key, label, color: palette[index] }))} />}
  </>;
}

type Person = { label: string; source: string } & ReturnType<typeof tally>;
function People({ rows, name, empty, href }: { rows: Person[]; name: string; empty: string; href: (row: Person, sentiment?: string) => string }) {
  if (!rows.length) return <p className="text-sm text-slate-400">{empty}</p>;
  return <div className="overflow-x-auto"><table className="w-full min-w-[480px] text-sm">
    <thead className="border-b border-white/10 text-xs text-slate-400"><tr><th scope="col" className="py-2 pr-3 text-left font-medium">{name}</th>
      <th scope="col" className="px-3 text-right font-medium">Posts</th><th scope="col" className="px-3 text-right font-medium">Interactions</th><th scope="col" className="w-36 pl-3 text-left font-medium">Sentiment</th></tr></thead>
    <tbody className="divide-y divide-white/5">{rows.map((row) => <tr key={`${row.source}:${row.label}`}>
      <th scope="row" className="max-w-56 py-1.5 pr-3 text-left font-normal"><Link href={href(row)} className={`block truncate ${link}`} title={row.label}>{row.label}</Link><span className="text-xs text-slate-400">{sourceLabel(row.source)}</span></th>
      <td className="px-3 text-right"><Count value={row.items} href={href(row)} label={`posts, ${row.label}`} /></td>
      <td className="px-3 text-right"><Count value={row.interactions} href={href(row)} label={`interactions, ${row.label}`} /></td>
      <td className="pl-3"><ToneBar tally={row} label={row.label} href={(sentiment) => href(row, sentiment)} /></td>
    </tr>)}</tbody></table></div>;
}
