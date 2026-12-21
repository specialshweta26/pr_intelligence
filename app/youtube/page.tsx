import Link from 'next/link';
import { and, desc, eq, like } from 'drizzle-orm';
import { TrendChart } from '@/components/trend-chart';
import { EmptyState, KpiCard, PageHeader } from '@/components/ui';
import { agilitasDayCount } from '@/lib/agilitas-scope';
import { getAgilitasScope } from '@/lib/agilitas-scope-server';
import { getCurrentProject } from '@/lib/data';
import { getDb } from '@/lib/db';
import { youtubeBrandSettings } from '@/lib/db/schema';
import { intelligenceScope } from '@/lib/intelligence-scope';
import { defaultMarket, marketLabel } from '@/lib/markets';
import { geographyChoices } from '@/lib/geography-choices';
import { youtubeAuditLogs } from '@/lib/db/schema';
import { editorOf } from '@/lib/youtube/access';
import { CATEGORIES, type Category } from '@/lib/youtube/relevance';
import { olderFoundRecently, overview, videoDetail, videoList, videosPerPage, type VideoFilters } from '@/lib/youtube/report';
import { youtubeSettings } from '@/lib/youtube/settings';
import { addDays, istDay } from '@/lib/youtube/windows';
import { Attribution, dayName, field, full, stamp, VideoRow, YoutubeTabs } from './parts';

export const metadata = { title: 'YouTube' };
export const dynamic = 'force-dynamic';

export default async function YoutubePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [project, given, params, settings] = await Promise.all([getCurrentProject(), getAgilitasScope(), searchParams, youtubeSettings()]);
  if (!project) return <EmptyState message="Select a brand to see its YouTube videos." />;
  const read = (name: string) => typeof params[name] === 'string' && params[name] ? params[name] as string : undefined;
  const scope = given ?? intelligenceScope({});
  const [brand] = await (await getDb()).select().from(youtubeBrandSettings).where(eq(youtubeBrandSettings.projectId, project.id));
  const canEdit = Boolean(await editorOf(project.id));
  const category = read('category');
  const filters: VideoFilters = {
    from: new Date(scope.from), to: new Date(scope.to), by: read('by') === 'found' ? 'found' : 'published',
    category: category && category in CATEGORIES ? category as Category : undefined, group: Number(read('group')) || undefined, channel: read('channel')?.match(/^[\w-]{10,40}$/)?.[0],
    side: read('side') === 'official' ? 'official' : read('side') === 'others' ? 'others' : undefined, review: read('review') === 'pending' ? 'pending' : undefined,
    found: read('found') === 'late' ? 'late' : undefined, show: read('show') === 'all' ? 'all' : read('show') === 'irrelevant' ? 'irrelevant' : undefined, q: read('q')?.slice(0, 100),
    market: scope.market ?? defaultMarket(project.marketMode), topic: read('topic')?.slice(0, 80), country: read('country')?.match(/^(?:[A-Z]{2}|unknown)$/)?.[0], sentiment: read('sentiment')?.match(/^[a-z]{3,12}$/)?.[0],
  };
  const order = read('order') === 'views' ? 'views' : read('order') === 'found' ? 'found' : 'newest';
  const page = Math.max(1, Math.floor(Number(read('page')) || 1));
  const keys = ['by', 'category', 'group', 'channel', 'side', 'review', 'found', 'show', 'topic', 'country', 'sentiment', 'q', 'order'] as const;
  /** The same page with other filters. The dates and brand travel on their own, in the bar at the top. */
  const href = (change: Record<string, string | number | undefined>, keep = true) => {
    const next = new URLSearchParams();
    for (const key of keys) { const value = keep ? read(key) : key === 'by' ? read('by') : undefined; if (value) next.set(key, value); }
    for (const [key, value] of Object.entries(change)) if (value === undefined) next.delete(key); else next.set(key, String(value));
    return `/youtube?${next}#videos`;
  };
  const dayHref = (day: string, side: string) => `/youtube?${new URLSearchParams({ rs: '1', brand: String(project.id), period: 'custom', start: day, end: day, side, ...(scope.market ? { market: scope.market } : {}), ...(filters.by === 'found' ? { by: 'found' } : {}) })}#videos`;

  const videoId = read('video')?.match(/^[\w-]{11}$/)?.[0];
  if (videoId) {
    const detail = await videoDetail(project.id, videoId);
    const [{ groups }, history] = await Promise.all([overview(project.id, filters, settings.lateHours),
      (await getDb()).select().from(youtubeAuditLogs).where(and(eq(youtubeAuditLogs.action, 'Video market corrected'), like(youtubeAuditLogs.detail, `${videoId.replace(/_/g, '\\_')}:%`))).orderBy(desc(youtubeAuditLogs.at)).limit(10)]);
    return <div>
      <PageHeader title="YouTube" subtitle={`One video found for ${project.name}`} /><YoutubeTabs here="/youtube" />
      <Link href={href({}, true)} className="text-sm text-sky-300 hover:underline">← All videos</Link>
      {detail ? <section className="panel mt-3 p-4">
        <VideoRow {...detail} detailHref="" groups={new Map(groups.map(({ id, name }) => [id, name]))} canEdit={canEdit} open />
        {detail.video.description && <details className="mt-2 text-sm text-slate-300"><summary className="cursor-pointer text-slate-400">Description</summary><p className="mt-2 whitespace-pre-wrap break-words">{detail.video.description}</p></details>}
        <p className="mt-2 text-xs text-slate-500">Details and figures last read from YouTube on {stamp.format(detail.video.refreshedAt)}.</p>
        {history.length > 0 && <><h2 className="mt-5 text-sm font-semibold">Corrections</h2><ul className="text-xs text-slate-400">{history.map((row) => <li key={row.id}>{stamp.format(row.at)} · {row.detail?.split(': ').slice(1).join(': ')}</li>)}</ul></>}
        <h2 className="mt-5 text-sm font-semibold">Comments on YouTube</h2>
        <p className="mb-2 text-xs text-slate-400">{detail.video.commentsOff ? 'The uploader has turned comments off.' : detail.video.commentsReadAt ? `Read on ${stamp.format(detail.video.commentsReadAt)}. The newest 200 are shown, as written: no sentiment or other score is worked out from them.` : 'Not read yet. Comments are collected for relevant recent videos.'}</p>
        <ul className="divide-y divide-white/10">{detail.comments.map((comment) => <li key={comment.commentId} className={`py-2 text-sm ${comment.parentId ? 'pl-6' : ''}`}>
          <a className="text-xs text-slate-400 hover:underline" target="_blank" rel="noreferrer" href={`https://www.youtube.com/watch?v=${videoId}&lc=${comment.commentId}`}>{comment.author ?? 'Someone'} · {stamp.format(comment.publishedAt)}{comment.likes ? ` · ${full(comment.likes)} likes` : ''}{comment.parentId ? ' · reply' : ''}</a>
          <p className="whitespace-pre-wrap break-words text-slate-200">{comment.text}</p></li>)}</ul>
      </section> : <EmptyState message="This video is no longer stored: it was removed from YouTube, or it was never found for this brand." />}
      <Attribution />
    </div>;
  }

  const base: VideoFilters = { from: filters.from, to: filters.to, by: filters.by, market: filters.market };
  const [{ facts, categories, channels, groups, days }, list, top, older] = await Promise.all([
    overview(project.id, base, settings.lateHours), videoList(project.id, filters, settings.lateHours, order, page),
    videoList(project.id, base, settings.lateHours, 'views'), olderFoundRecently(project.id),
  ]);
  const names = new Map(groups.map(({ id, name }) => [id, name]));
  const byDay = new Map(days.map((row) => [row.day, row]));
  const today = istDay(new Date());
  const points = Array.from({ length: agilitasDayCount(scope) }, (_, i) => addDays(scope.start, i)).filter((day) => day <= today).map((day) => {
    const { n = 0, official = 0 } = byDay.get(day) ?? {};
    const value = (items: number) => ({ items, net: null, interactions: null, previous: 0 });
    return { key: day, label: dayName(day), title: dayName(day), values: { others: value(n - official), official: value(official) }, hrefs: { others: dayHref(day, 'others'), official: dayHref(day, 'official') } };
  });
  const narrowed = keys.some((key) => key !== 'by' && key !== 'order' && read(key));
  const chip = (on: boolean) => `rounded-full border px-2.5 py-1 text-xs ${on ? 'border-sky-400 bg-sky-500/20 text-sky-100' : 'border-white/15 text-slate-300 hover:bg-white/5'}`;

  return <div className="space-y-6">
    <div>
      <PageHeader title="YouTube" subtitle={`Videos about ${project.name} on YouTube, ${dayName(scope.start)} to ${dayName(scope.end)}, by the date they were ${filters.by === 'found' ? 'found' : 'published'}`} />
      <YoutubeTabs here="/youtube" />
      {!settings.enabled || !brand?.active ? <p className="panel mb-4 p-4 text-sm text-amber-200">YouTube collection is {settings.enabled ? 'not set up for this brand' : 'switched off'}. <Link href="/youtube/setup" className="underline">Open Setup</Link> to start it.</p> : null}
      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">Dates apply to:
        <Link href={href({ by: undefined })} className={chip(filters.by === 'published')}>When published</Link><Link href={href({ by: 'found' })} className={chip(filters.by === 'found')}>When found</Link></div>
    </div>

    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
      <KpiCard label="Relevant videos" value={full(facts.relevant)} hint={`of ${full(facts.all)} that YouTube returned`} href={href({}, false)} />
      <KpiCard label="From official channels" value={full(facts.official)} hint={`${full(facts.relevant - facts.official)} from others`} href={href({ side: 'official' }, false)} />
      <KpiCard label="Channels" value={full(facts.channels)} hint="with a relevant video" href="#channels" />
      <KpiCard label="To review" value={full(facts.pending)} hint="the rules were not sure" href={href({ review: 'pending' }, false)} />
      <KpiCard label="Found late" value={full(facts.late)} hint={`more than ${settings.lateHours} hours after publishing`} href={href({ found: 'late' }, false)} />
    </section>

    <TrendChart title="Relevant videos per day" points={points} metrics={['items']} labels={{ items: 'Videos' }} hint="Click any point to list its videos."
      series={[{ key: 'others', label: 'Other channels', color: '#38bdf8' }, { key: 'official', label: 'Official channels', color: '#f59e0b' }]} />

    <div className="grid gap-4 lg:grid-cols-3">
      <section className="panel p-4"><h2 className="mb-2 text-sm font-semibold">Kinds of video</h2>
        {categories.length ? <ul className="space-y-1.5">{categories.map(({ category: key, label, n }) => <li key={key}><Link href={href({ category: key }, false)} className="flex justify-between text-sm text-slate-300 hover:text-sky-200"><span>{label}</span><span>{full(n)}</span></Link></li>)}</ul> : <p className="text-sm text-slate-400">None in these dates.</p>}</section>
      <section className="panel p-4"><h2 className="mb-2 text-sm font-semibold">Found by keyword group</h2>
        {groups.length ? <ul className="space-y-1.5">{groups.map((group) => <li key={group.id}><Link href={href({ group: group.id }, false)} className="flex justify-between text-sm text-slate-300 hover:text-sky-200"><span>{group.name}{!group.active && ' (off)'}</span><span>{full(group.n)}</span></Link></li>)}</ul> : <p className="text-sm text-slate-400">No keyword groups yet.</p>}
        <p className="mt-2 text-xs text-slate-500">A video can match several groups.</p></section>
      <section id="channels" className="panel p-4"><h2 className="mb-2 text-sm font-semibold">Channels with the most videos</h2>
        {channels.length ? <ul className="space-y-1.5">{channels.map((channel) => <li key={channel.channelId}><Link href={href({ channel: channel.channelId ?? undefined }, false)} className="flex justify-between gap-3 text-sm text-slate-300 hover:text-sky-200"><span className="truncate">{channel.title ?? 'Unknown channel'}</span><span>{full(channel.n)}</span></Link></li>)}</ul> : <p className="text-sm text-slate-400">None in these dates.</p>}</section>
    </div>

    <div className="grid gap-4 lg:grid-cols-2">
      <section className="panel p-4"><h2 className="mb-2 text-sm font-semibold">Most viewed</h2>
        <ol className="space-y-2">{top.rows.slice(0, 8).map(({ video }) => <li key={video.videoId} className="flex justify-between gap-3 text-sm"><Link href={href({ video: video.videoId }, false).replace('#videos', '')} className="truncate text-slate-200 hover:underline">{video.title}</Link><span className="shrink-0 text-slate-400">{full(video.views)} views</span></li>)}</ol>
        <p className="mt-2 text-xs text-slate-500">Each video’s own YouTube figures. Views are not added up across channels: YouTube’s rules need its approval for that.</p></section>
      <section className="panel p-4"><h2 className="mb-2 text-sm font-semibold">Older videos found in the last 7 days</h2>
        {older.length ? <ul className="space-y-2">{older.map(({ video, link }) => <li key={video.videoId} className="flex justify-between gap-3 text-sm"><Link href={href({ video: video.videoId }, false).replace('#videos', '')} className="truncate text-slate-200 hover:underline">{video.title}</Link><span className="shrink-0 text-slate-400" title={`Found ${stamp.format(link.firstSeenAt)}`}>published {dayName(istDay(video.publishedAt))}</span></li>)}</ul> : <p className="text-sm text-slate-400">None. The backfill and rechecks add them here.</p>}</section>
    </div>

    <section id="videos" className="panel p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-2 text-sm font-semibold">{filters.review ? 'Videos to review' : filters.show === 'irrelevant' ? 'Videos left out' : 'Videos'} ({full(list.total)})</h2>
        <Link href={href({ show: undefined, review: undefined })} className={chip(!filters.show && !filters.review)}>Relevant</Link>
        <Link href={href({ show: 'irrelevant', review: undefined, category: undefined })} className={chip(filters.show === 'irrelevant')}>Left out</Link>
        <Link href={href({ review: 'pending', show: undefined, category: undefined })} className={chip(filters.review === 'pending')}>To review</Link>
        {filters.market && filters.market !== 'all' && <span className={chip(true)}>{geographyChoices[filters.market as keyof typeof geographyChoices] ?? marketLabel(filters.market)}</span>}
        {filters.topic && <span className={chip(true)}>Tag: {filters.topic}</span>}
        {filters.country && <span className={chip(true)}>Channel country: {filters.country === 'unknown' ? 'unknown' : marketLabel(filters.country.toLowerCase())}</span>}
        {filters.sentiment && <span className={chip(true)}>Sentiment: {filters.sentiment}</span>}
        {narrowed && <Link href={href({}, false)} className="text-xs text-sky-300 hover:underline">Clear filters</Link>}
        <form className="ml-auto flex gap-2" action="/youtube#videos">
          {keys.filter((key) => key !== 'q' && key !== 'order' && read(key)).map((key) => <input key={key} type="hidden" name={key} value={read(key)} />)}
          <input name="q" defaultValue={filters.q} placeholder="Title or channel" aria-label="Search title or channel" className={field} />
          <select name="order" defaultValue={order} aria-label="Order" className={field}><option value="newest">Newest first</option><option value="views">Most viewed</option><option value="found">Latest found</option></select>
          <button className="rounded-lg border border-white/15 px-3 text-sm">Show</button></form>
      </div>
      <div className="mt-2 divide-y divide-white/10">{list.rows.map((row) => <VideoRow key={row.video.videoId} {...row} detailHref={href({ video: row.video.videoId }).replace('#videos', '')} groups={names} canEdit={canEdit} />)}</div>
      {!list.rows.length && <p className="py-6 text-center text-sm text-slate-400">No videos match these dates and filters.</p>}
      {list.total > videosPerPage && <p className="mt-3 flex justify-between text-sm">{page > 1 ? <Link className="text-sky-300" href={href({ page: page - 1 })}>← Previous</Link> : <span />}<span className="text-slate-400">Page {page} of {Math.ceil(list.total / videosPerPage)}</span>{page * videosPerPage < list.total ? <Link className="text-sky-300" href={href({ page: page + 1 })}>Next →</Link> : <span />}</p>}
    </section>
    <Attribution />
  </div>;
}
