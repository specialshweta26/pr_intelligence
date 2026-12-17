import Link from 'next/link';
import { ExternalLink } from 'lucide-react';
import { Count, Section, StatLink, ToneBar, fmt, link } from '@/components/insight-kit';
import { InstagramDailyChart, type DailyView } from '@/components/instagram-daily-chart';
import { tagSignals, type TagSignal } from '@/lib/instagram-tag-signals';
import { instagramFormatLabels, type InstagramFormat } from '@/lib/instagram-formats';
import { demographicBreakdowns, type DayMetrics } from '@/lib/instagram-insights';
import { bestOf, engagementRate, hashtagPerformance, postEngagement, postTotals, storyTotals, type CommentTone, type InstagramPost, type InstagramReport, type InstagramTagged } from '@/lib/instagram-report';

export const instagramViews = { overview: 'Overview', posts: 'Posts', stories: 'Stories', ads: 'Ads', audience: 'Audience', comments: 'Comments', tagged: 'Tagged posts' } as const;
export type InstagramView = keyof typeof instagramViews;
const colors = { blue: '#3987e5', orange: '#d95926', green: '#199e70' };
const time = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const day = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const onDay = (value: string) => day.format(new Date(`${value.slice(0, 10)}T00:00:00Z`));
const istDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata' });
export const percent = (value: number | null | undefined, digits = 2) => value == null ? '—' : `${value.toFixed(digits)}%`;
const rounded = (value: number | null) => value === null ? null : Math.round(value);
const duration = (ms: number | null | undefined) => {
  if (ms == null) return '—';
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${(ms / 1000).toFixed(1)} s`;
  return seconds < 3600 ? `${Math.floor(seconds / 60)} min ${seconds % 60} s` : `${Math.floor(seconds / 3600)} h ${Math.floor(seconds % 3600 / 60)} min`;
};
const heads = 'border-b border-white/10 text-xs text-slate-400';
type Links = { view: (view: InstagramView, filters?: Record<string, string | undefined>) => string; comments: (filters?: Record<string, string | undefined>) => string };

/** A change of the daily average. Past four times, a multiple reads better than a percentage. */
export const changeText = (value: number) => value >= 300 ? `▲ ${Math.round(value / 100 + 1)} times as many a day`
  : `${value > 0 ? '▲' : value < 0 ? '▼' : '•'} ${Math.abs(Math.round(value))}% a day`;
function Change({ value }: { value: number | null }) {
  return value === null ? null : <>{changeText(value)} vs the period before</>;
}
/** A share that is not complete never reads as 100%. */
export const shareText = (value: number) => value < 100 && value > 99 ? 'over 99%' : `${Math.round(value)}%`;
const region = new Intl.DisplayNames('en', { type: 'region' });
export const adShare = (report: Pick<InstagramReport, 'summary'>) => {
  const [views, ads] = [report.summary('views'), report.summary('viewsAds')];
  return views.total && ads.total !== null && ads.days === views.days ? { ads: ads.total, organic: views.total - ads.total, share: 100 * ads.total / views.total } : null;
};

/** Every day of the period, so a day without a reading is a gap and not a missing column. */
function calendar(scope: { start: string; end: string }) {
  const days: string[] = [];
  for (let at = Date.parse(scope.start); at <= Date.parse(scope.end); at += 86_400_000) days.push(new Date(at).toISOString().slice(0, 10));
  return days;
}
const single = (id: keyof DayMetrics, label: string, note?: string): DailyView => ({ id, label, note, series: [{ key: id, label, color: colors.blue }] });

export function InstagramOverview({ report, scope, links, commentCount, tagged }: { report: InstagramReport; scope: { start: string; end: string }; links: Links; commentCount: number | null; tagged: InstagramTagged | null }) {
  const { snapshot, totals, window, days, growth, summary } = report;
  const best = bestOf(report.posts);
  const ads = adShare(report);
  const readings = new Map(days.map(({ day: key, metrics }) => [key, metrics]));
  const counting = new Set(days.filter((entry) => entry.counting).map((entry) => entry.day));
  const card = (label: string, metric: keyof DayMetrics) => {
    const value = summary(metric);
    return <StatLink label={label} value={fmt(value.total)} note={<Change value={value.change} />} />;
  };
  const reach = summary('reach');
  const stories = storyTotals(report.stories);
  return <>
    <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatLink label="Followers" value={fmt(snapshot?.followers)} href={links.view('audience')}
        note={growth ? `${growth.delta >= 0 ? '+' : ''}${fmt(growth.delta)} in total, ${onDay(growth.from)} to ${onDay(growth.to)}` : 'Growth shows after a second daily reading'} />
      {window ? <StatLink label="People reached" value={fmt(window.reach)} note={`Each person once, ${onDay(window.start)} to ${onDay(window.end)}${window.reachAds !== undefined ? `. Ads reached ${fmt(window.reachAds)}` : ''}`} />
        : <StatLink label="People reached a day" value={fmt(rounded(reach.average))} note={reach.total === null ? undefined : 'Daily average. Meta counts each person once only for 7 or 30 days, so choose one of those periods for the total'} />}
      <StatLink label="Views" value={fmt(summary('views').total)} note={ads ? <>{fmt(ads.organic)} organic, {fmt(ads.ads)} from ads ({shareText(ads.share)})</> : undefined} />
      {card('Interactions', 'interactions')}
      <StatLink label="New followers" value={fmt(summary('newFollowers').total)} note={summary('unfollows').total === null ? undefined : `${fmt(summary('unfollows').total)} left. Meta counts this about two days late`} />
      {window ? <StatLink label="Accounts engaged" value={fmt(window.engaged)} note={`Each account once, ${onDay(window.start)} to ${onDay(window.end)}`} />
        : <StatLink label="Accounts engaged a day" value={fmt(rounded(summary('engaged').average))} note="Daily average" />}
      {card('Profile visits', 'profileViews')}
      {card('Website clicks', 'websiteClicks')}
    </div>
    <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
      <StatLink label="Posts published" value={fmt(totals.posts)} href={totals.posts ? links.view('posts') : undefined} note={totals.reels ? `${totals.reels} Reels` : undefined} />
      <StatLink label="Engagement rate" value={percent(totals.rate)} href={totals.rate === null ? undefined : links.view('posts')} note="Likes and comments ÷ reach of these posts" />
      <StatLink label="Stories saved" value={fmt(stories.stories)} href={stories.stories ? links.view('stories') : undefined} note={stories.views === null ? 'Saved from the day Agilitas Brand Intelligence started reading them' : `${fmt(stories.views)} views`} />
      <StatLink label="Comments and replies" value={fmt(commentCount)} href={commentCount ? links.view('comments') : undefined} note={commentCount === null ? 'Only the brand’s owner can read them' : undefined} />
      <StatLink label="Tagged posts" value={fmt(tagged?.posts.length)} href={tagged?.posts.length ? links.view('tagged') : undefined} note={tagged ? `By ${fmt(tagged.people.length)} people` : undefined} />
    </div>

    <div className="mb-5"><InstagramDailyChart title="Account by day" note="A Meta day runs from 13:30 IST to 13:30 IST and is named by the date it ends. Comparisons with the period before leave out a day Meta is still counting."
      rows={calendar(scope).map((key) => { const metrics = readings.get(key); return { day: key, counting: counting.has(key), href: metrics?.viewsAds ? `${links.view('ads', { adday: key, network: 'instagram', sort: 'impressions' })}#ads-list` : undefined, values: { ...metrics, viewsOrganic: metrics?.views !== undefined && metrics.viewsAds !== undefined ? Math.max(0, metrics.views - metrics.viewsAds) : null } }; })}
      views={[
        { id: 'views', label: 'Views', opens: true, series: [{ key: 'viewsOrganic', label: 'Organic', color: colors.green }, { key: 'viewsAds', label: 'From ads', color: colors.orange }] },
        single('reach', 'Reach', 'One person reached on two days counts on both, so these days do not add up to people reached.'),
        { id: 'followType', label: 'Who saw it', series: [{ key: 'reachFollowers', label: 'Followers', color: colors.blue }, { key: 'reachOthers', label: 'Not following', color: colors.orange }] },
        single('interactions', 'Interactions'), single('engaged', 'Accounts engaged'), single('newFollowers', 'New followers', 'Meta counts new followers about two days late.'),
        single('profileViews', 'Profile visits'), single('websiteClicks', 'Website clicks'),
      ]} /></div>

    {best.post && <Section title="What worked best" note="By likes and comments, among the posts published in this period.">
      <dl className="grid gap-4 text-sm md:grid-cols-3">
        <div><dt className="text-xs text-slate-400">Top post</dt><dd className="mt-1"><PostTitle post={best.post} /><span className="block text-xs text-slate-400">{fmt(postEngagement(best.post))} likes and comments</span></dd></div>
        {best.format && <div><dt className="text-xs text-slate-400">Format</dt><dd className="mt-1">{instagramFormatLabels[best.format.label as InstagramFormat]}
          <span className="block text-xs text-slate-400">{fmt(Math.round(best.format.average))} on average over {best.format.posts} {best.format.posts === 1 ? 'post' : 'posts'}</span></dd></div>}
        {best.hour && <div><dt className="text-xs text-slate-400">Hour of publishing (IST)</dt><dd className="mt-1">{best.hour.label}:00
          <span className="block text-xs text-slate-400">{fmt(Math.round(best.hour.average))} on average over {best.hour.posts} {best.hour.posts === 1 ? 'post' : 'posts'}</span></dd></div>}
      </dl>
    </Section>}
  </>;
}

function PostTitle({ post }: { post: Pick<InstagramPost, 'title' | 'url'> }) {
  return post.url ? <a href={post.url} target="_blank" rel="noreferrer" className={link}>{post.title}<ExternalLink className="ml-1 inline size-3 text-slate-500" /></a> : <>{post.title}</>;
}

const postColumns = {
  reach: ['Reach', ({ reach }) => reach], views: ['Views', ({ views }) => views], likes: ['Likes', ({ likes }) => likes], comments: ['Comments', ({ comments }) => comments],
  saves: ['Saves', ({ saves }) => saves], shares: ['Shares', ({ shares }) => shares], reposts: ['Reposts', ({ reposts }) => reposts], engagement: ['Engagement', postEngagement],
  rate: ['Eng. rate', (post) => engagementRate([post])], interactions: ['All interactions', ({ interactions }) => interactions], follows: ['Follows', ({ follows }) => follows],
  visits: ['Profile visits', ({ profileVisits }) => profileVisits], watch: ['Avg watch', ({ averageWatchMs }) => averageWatchMs], watched: ['Total watch', ({ totalWatchMs }) => totalWatchMs],
  skip: ['Skip rate', ({ skipRate }) => skipRate],
} satisfies Record<string, [string, (post: InstagramPost) => number | null | undefined]>;
const show = (key: string, value: number | null | undefined) => key === 'rate' ? percent(value) : key === 'skip' ? percent(value, 1) : key === 'watch' || key === 'watched' ? duration(value) : fmt(value);

export function InstagramPosts({ report, scope, links, tones, sort, format }: {
  report: InstagramReport; scope: { start: string; end: string }; links: Links; tones: Map<string, CommentTone> | null; sort?: string; format?: string;
}) {
  const formats = [...new Set(report.posts.map((post) => post.format))];
  const chosen = formats.includes(format as InstagramFormat) ? format : undefined;
  const posts = report.posts.filter((post) => !chosen || post.format === chosen);
  const column = sort && Object.hasOwn(postColumns, sort) ? sort as keyof typeof postColumns : undefined;
  const sorted = [...posts].sort((a, b) => column ? (postColumns[column][1](b) ?? -1) - (postColumns[column][1](a) ?? -1) : (b.date ?? '').localeCompare(a.date ?? ''));
  const totals = postTotals(posts);
  const tags = hashtagPerformance(posts);
  const byDay = Map.groupBy(posts, ({ date }) => istDay.format(new Date(date!)));
  if (!report.posts.length) return <Section title="Posts"><p className="text-sm text-slate-400">Nothing was published in this period. Choose a longer one to see earlier posts.</p></Section>;
  const keys = Object.keys(postColumns) as (keyof typeof postColumns)[];
  return <>
    {formats.length > 1 && <nav aria-label="Format" className="mb-4 flex flex-wrap gap-1 text-sm">{[undefined, ...formats].map((entry) => <Link key={entry ?? 'all'} href={links.view('posts', { format: entry, sort: column })}
      aria-current={chosen === entry ? 'page' : undefined} className={`rounded-md px-3 py-1.5 ${chosen === entry ? 'bg-sky-500/20 text-sky-200' : 'bg-white/5 text-slate-300'}`}>{entry ? instagramFormatLabels[entry] : 'All formats'}</Link>)}</nav>}
    <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatLink label="Posts" value={fmt(totals.posts)} />
      <StatLink label="Engagement" value={fmt(totals.engagement)} note={`${fmt(totals.likes)} likes, ${fmt(totals.comments)} comments`} />
      <StatLink label="Engagement per post" value={totals.perPost === null ? '—' : fmt(Math.round(totals.perPost))} />
      <StatLink label="Engagement rate" value={percent(totals.rate)} note="Likes and comments ÷ reach" />
      <StatLink label="Views" value={fmt(totals.views)} note={totals.reels ? `${fmt(totals.reelViews)} on Reels` : undefined} />
      <StatLink label="Reach, added up" value={fmt(totals.reach)} note="A person who saw two posts counts twice" />
      <StatLink label="Saves and shares" value={totals.saves === null && totals.shares === null ? '—' : fmt((totals.saves ?? 0) + (totals.shares ?? 0))} note={`${fmt(totals.saves)} saves, ${fmt(totals.shares)} shares`} />
      <StatLink label="Reels watch time" value={duration(totals.watchMs)} note={totals.averageWatchMs === null ? undefined : `${duration(totals.averageWatchMs)} per play`} />
    </div>
    <div className="mb-5"><InstagramDailyChart title="Posts by day published" note="Figures are the post’s total so far, on the day it was published."
      rows={calendar(scope).map((key) => { const group = byDay.get(key) ?? []; const sum = postTotals(group); return { day: key, values: { posts: group.length, likes: sum.likes, comments: sum.comments, saves: sum.saves, reach: sum.reach, views: sum.views } }; })}
      views={[{ id: 'engagement', label: 'Engagement', series: [{ key: 'likes', label: 'Likes', color: colors.blue }, { key: 'comments', label: 'Comments', color: colors.orange }, { key: 'saves', label: 'Saves', color: colors.green }] },
        ...(['posts', 'reach', 'views'] as const).map((key) => ({ id: key, label: { posts: 'Posts', reach: 'Reach', views: 'Views' }[key], series: [{ key, label: { posts: 'Posts', reach: 'Reach', views: 'Views' }[key], color: colors.blue }] }))]} /></div>

    <div className="mb-5 grid gap-5 xl:grid-cols-2">
      <Section title="By format"><div className="overflow-x-auto"><table className="w-full text-sm"><thead className={heads}><tr><th scope="col" className="py-2 text-left font-medium">Format</th>
        {['Posts', 'Engagement', 'Per post', 'Eng. rate', 'Reach per post'].map((name) => <th key={name} scope="col" className="px-2 text-right font-medium">{name}</th>)}</tr></thead>
        <tbody className="divide-y divide-white/5">{formats.map((entry) => { const group = report.posts.filter((post) => post.format === entry); const sum = postTotals(group); return <tr key={entry}>
          <th scope="row" className="py-2 text-left font-normal">{instagramFormatLabels[entry]}</th>
          <td className="px-2 text-right"><Count value={sum.posts} href={links.view('posts', { format: entry })} label={instagramFormatLabels[entry]} /></td>
          <td className="px-2 text-right tabular-nums">{fmt(sum.engagement)}</td><td className="px-2 text-right tabular-nums">{fmt(rounded(sum.perPost))}</td><td className="px-2 text-right tabular-nums">{percent(sum.rate)}</td>
          <td className="px-2 text-right tabular-nums">{sum.reach === null ? '—' : fmt(Math.round(sum.reach / sum.posts))}</td></tr>; })}</tbody></table></div></Section>
      <Section title="Hashtags in captions">{tags.length ? <table className="w-full text-sm"><thead className={heads}><tr><th scope="col" className="py-2 text-left font-medium">Hashtag</th>
        {['Posts', 'Engagement', 'Eng. rate'].map((name) => <th key={name} scope="col" className="px-2 text-right font-medium">{name}</th>)}</tr></thead>
        <tbody className="divide-y divide-white/5">{tags.slice(0, 10).map(({ tag, posts: used, engagement, rate }) => <tr key={tag}><th scope="row" className="py-1.5 text-left font-normal">#{tag}</th>
          <td className="px-2 text-right tabular-nums">{used}</td><td className="px-2 text-right tabular-nums">{fmt(engagement)}</td><td className="px-2 text-right tabular-nums">{percent(rate)}</td></tr>)}</tbody></table>
        : <p className="text-sm text-slate-400">These captions use no hashtags.</p>}</Section>
    </div>

    <Section title="All posts" note="Click a column to sort by it. Each post opens on Instagram.">
      <div className="overflow-x-auto"><table className="w-full text-sm">
        <thead className={heads}><tr className="align-bottom"><th scope="col" className="py-2 pr-3 text-left font-medium"><Link href={links.view('posts', { format: chosen })} className={column ? 'hover:text-sky-300' : 'text-sky-300'}>Post, newest first</Link></th>
          {keys.map((key) => <th key={key} scope="col" aria-sort={column === key ? 'descending' : undefined} className="px-2 text-right font-medium"><Link href={links.view('posts', { format: chosen, sort: key })} className={column === key ? 'text-sky-300' : 'hover:text-sky-300'}>{postColumns[key][0]}</Link></th>)}
          {tones && <th scope="col" className="w-32 min-w-32 pl-3 text-left font-medium">Comment tone</th>}</tr></thead>
        <tbody className="divide-y divide-white/5">{sorted.map((post) => { const tone = tones?.get(post.id); return <tr key={post.id} className="align-top">
          <th scope="row" className="min-w-56 max-w-72 py-2 pr-3 text-left font-normal"><span className="line-clamp-2"><PostTitle post={post} /></span>
            <span className="block text-xs text-slate-400">{post.date ? time.format(new Date(post.date)) : 'No date'} · {instagramFormatLabels[post.format]}</span></th>
          {keys.map((key) => <td key={key} className="whitespace-nowrap px-2 py-2 text-right tabular-nums">{show(key, postColumns[key][1](post))}</td>)}
          {tones && <td className="py-3 pl-3">{tone ? <ToneBar tally={tone} label={post.title} href={(sentiment) => links.comments({ post: post.id, sentiment })} /> : <span className="text-xs text-slate-400">—</span>}</td>}
        </tr>; })}</tbody>
      </table></div>
      <p className="mt-2 text-xs text-slate-400">Reels have no follows or profile visits, and only Reels have watch time and skip rate. Comment tone covers comments written in the selected period.</p>
    </Section>
  </>;
}

export function InstagramStories({ report, scope }: { report: InstagramReport; scope: { start: string; end: string } }) {
  const { stories } = report;
  const totals = storyTotals(stories);
  const about = 'Instagram removes a story and its figures after 24 hours. Agilitas Brand Intelligence saves live stories every two hours while it is running, so stories from before it started, or from a day it was off, are not here.';
  if (!stories.length) return <Section title="Stories"><p className="text-sm text-slate-400">No stories were saved in this period. {about}</p></Section>;
  const byDay = Map.groupBy(stories, ({ publishedAt }) => istDay.format(publishedAt));
  const columns = [['Reach', 'reach'], ['Views', 'views'], ['Interactions', 'interactions'], ['Replies', 'replies'], ['Shares', 'shares'], ['Follows', 'follows'], ['Profile visits', 'profileVisits'], ['Profile activity', 'profileActivity'],
    ['Taps forward', 'tapsForward'], ['Taps back', 'tapsBack'], ['Next account', 'swipesForward'], ['Exits', 'exits']] as const;
  return <>
    <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatLink label="Stories" value={fmt(totals.stories)} note={`${totals.videos} videos, ${totals.stories - totals.videos} photos`} />
      <StatLink label="Views" value={fmt(totals.views)} />
      <StatLink label="Replies and shares" value={totals.replies === null && totals.shares === null ? '—' : fmt((totals.replies ?? 0) + (totals.shares ?? 0))} note={`${fmt(totals.replies)} replies, ${fmt(totals.shares)} shares`} />
      <StatLink label="Stayed" value={percent(totals.stayed, 0)} note="Views that did not end with leaving stories" />
      <StatLink label="Taps forward" value={fmt(totals.tapsForward)} /><StatLink label="Taps back" value={fmt(totals.tapsBack)} />
      <StatLink label="Profile visits" value={fmt(totals.profileVisits)} /><StatLink label="New follows" value={fmt(totals.follows)} />
    </div>
    <div className="mb-5"><InstagramDailyChart title="Stories by day" rows={calendar(scope).map((key) => { const group = byDay.get(key) ?? []; const sum = storyTotals(group); return { day: key, values: { videos: sum.videos, photos: sum.stories - sum.videos, views: sum.views, reach: sum.reach } }; })}
      views={[{ id: 'stories', label: 'Stories', series: [{ key: 'photos', label: 'Photos', color: colors.blue }, { key: 'videos', label: 'Videos', color: colors.orange }] },
        { id: 'views', label: 'Views', series: [{ key: 'views', label: 'Views', color: colors.blue }] }, { id: 'reach', label: 'Reach', note: 'The reach of each story added up. A person who saw two stories counts twice.', series: [{ key: 'reach', label: 'Reach', color: colors.blue }] }]} /></div>
    <Section title="All stories" note={about}>
      <div className="overflow-x-auto"><table className="w-full text-sm"><thead className={heads}><tr><th scope="col" className="py-2 pr-3 text-left font-medium">Story (IST)</th>
        {columns.map(([name]) => <th key={name} scope="col" className="px-2 text-right font-medium">{name}</th>)}<th scope="col" className="pl-2 text-right font-medium">Stayed</th></tr></thead>
        <tbody className="divide-y divide-white/5">{stories.map((story) => { const { live } = story; return <tr key={story.storyId}>
          <th scope="row" className="whitespace-nowrap py-2 pr-3 text-left font-normal">{live && story.url ? <a href={story.url} target="_blank" rel="noreferrer" className={link}>{time.format(story.publishedAt)}<ExternalLink className="ml-1 inline size-3 text-slate-500" /></a> : time.format(story.publishedAt)}
            <span className="block text-xs text-slate-400">{story.mediaType === 'video' ? 'Video' : 'Photo'}{live ? ' · still live' : ''}{story.caption ? ` · ${story.caption.slice(0, 60)}` : ''}</span></th>
          {columns.map(([, key]) => <td key={key} className="px-2 text-right tabular-nums">{fmt(story.metrics[key])}</td>)}<td className="pl-2 text-right tabular-nums">{percent(storyTotals([story]).stayed, 0)}</td></tr>; })}</tbody></table></div>
    </Section>
  </>;
}

const genders: Record<string, string> = { M: 'Men', F: 'Women', U: 'Not stated' };
export function InstagramAudience({ report, scope }: { report: InstagramReport; scope: { start: string; end: string } }) {
  const { insights, window, growth, snapshot, summary } = report;
  const readings = new Map(report.days.map(({ day: key, metrics }) => [key, metrics]));
  const known = new Map(report.readings.map(({ day: key, value }) => [key, value]));
  const split = window?.reachFollowers !== undefined && window.reachOthers !== undefined ? 100 * window.reachFollowers / ((window.reachFollowers + window.reachOthers) || 1) : null;
  const groups = (['country', 'city', 'age', 'gender'] as const).map((key) => ({ key, rows: insights?.followers[key] ?? [] })).filter(({ rows }) => rows.length);
  return <>
    <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatLink label="Followers" value={fmt(snapshot?.followers)} note={growth ? `${growth.delta >= 0 ? '+' : ''}${fmt(growth.delta)} in total, ${onDay(growth.from)} to ${onDay(growth.to)}` : undefined} />
      <StatLink label="New followers" value={fmt(summary('newFollowers').total)} note="As counted by Meta, about two days late" />
      <StatLink label="Unfollowed" value={fmt(summary('unfollows').total)} />
      <StatLink label="Reached people who follow" value={percent(split, 1)} note={window ? `${onDay(window.start)} to ${onDay(window.end)}` : 'Choose 7 or 30 days to see this'} />
    </div>
    <div className="mb-5"><InstagramDailyChart title="Followers by day" rows={calendar(scope).map((key) => ({ day: key, values: { newFollowers: readings.get(key)?.newFollowers, unfollows: readings.get(key)?.unfollows, total: known.get(key) } }))}
      views={[single('newFollowers', 'New followers', 'Meta counts new followers about two days late.'), single('unfollows', 'Unfollowed'), { id: 'total', label: 'Total', note: 'One reading a day, from the day Agilitas Brand Intelligence first recorded this handle.', series: [{ key: 'total', label: 'Followers', color: colors.blue }] }]} /></div>
    {groups.length ? <div className="grid gap-5 xl:grid-cols-2">{groups.map(({ key, rows }) => {
      const sum = rows.reduce((total, { value }) => total + value, 0);
      const ordered = key === 'age' ? [...rows].sort((a, b) => a.label.localeCompare(b.label)) : rows.slice(0, 10);
      const max = Math.max(...rows.map(({ value }) => value));
      return <Section key={key} title={`Followers by ${demographicBreakdowns[key].toLowerCase()}`} note={key === 'country' || key === 'city' ? `Top ${ordered.length} of the ${rows.length} Meta lists` : undefined}>
        <ul className="space-y-1.5 text-sm">{ordered.map(({ label, value }) => <li key={label} className="grid grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-3">
          <span className="truncate" title={label}>{key === 'country' ? region.of(label) ?? label : key === 'gender' ? genders[label] ?? label : label}</span>
          <span className="h-2.5 rounded-r" style={{ width: `${Math.max(1, 100 * value / max)}%`, background: colors.blue }} />
          <span className="text-right tabular-nums">{fmt(value)} <span className="inline-block w-12 text-xs text-slate-400">{percent(100 * value / sum, 1)}</span></span></li>)}</ul>
      </Section>; })}</div>
      : <Section title="Who follows"><p className="text-sm text-slate-400">No follower profile yet. Meta shares it for handles with at least 100 followers, after a refresh.</p></Section>}
    {insights?.followersAt && <p className="mt-3 text-xs text-slate-400">Follower profile read {time.format(new Date(insights.followersAt))} IST. It describes today’s followers, not the selected period, and leaves out followers Meta cannot place.</p>}
  </>;
}

export function InstagramComments({ data, scope, links, posts }: {
  data: { all: CommentTone; byDay: Map<string, CommentTone>; byPost: Map<string, CommentTone>; people: ({ name: string } & CommentTone)[] }; scope: { start: string; end: string }; links: Links; posts: Pick<InstagramPost, 'id' | 'title' | 'url'>[];
}) {
  const { all, byDay, byPost, people } = data;
  const titles = new Map(posts.map((post) => [post.id, post]));
  if (!all.items) return <Section title="Comments"><p className="text-sm text-slate-400">No comments or replies in this period.</p></Section>;
  const ranked = [...byPost].sort((a, b) => b[1].items - a[1].items).slice(0, 10);
  const list = (title: string, rows: typeof people, sentiment?: 'positive' | 'negative') => <Section title={title}><ul className="space-y-1.5 text-sm">{rows.slice(0, 10).map((person) => <li key={person.name} className="flex justify-between gap-3">
    <span className="truncate">@{person.name}</span><Count value={sentiment ? person[sentiment] : person.items} href={links.comments({ author: person.name, sentiment })} label={`comments by ${person.name}`} /></li>)}</ul></Section>;
  return <>
    <Section className="mb-5" title="Comment tone" note="Comments and replies by other people on the brand’s posts."><p className="mb-3 text-2xl font-semibold"><Count value={all.items} href={links.comments()} label="comments and replies" /></p>
      <ToneBar tally={all} label="Comments" legend href={(sentiment) => links.comments({ sentiment })} /></Section>
    <div className="mb-5"><InstagramDailyChart title="Comment tone by day" rows={calendar(scope).map((key) => { const tone = byDay.get(key); return { day: key, values: { positive: tone?.positive ?? 0, neutral: (tone?.neutral ?? 0) + (tone?.mixed ?? 0) + (tone?.unclassified ?? 0), negative: tone?.negative ?? 0 } }; })}
      views={[{ id: 'tone', label: 'Tone', series: [{ key: 'positive', label: 'Positive', color: '#34d399' }, { key: 'neutral', label: 'Neutral, mixed or unclear', color: '#94a3b8' }, { key: 'negative', label: 'Negative', color: '#f87171' }] }]} /></div>
    {ranked.length > 0 && <Section className="mb-5" title="Most discussed posts"><ul className="divide-y divide-white/5 text-sm">{ranked.map(([id, tone]) => { const post = titles.get(id); return <li key={id} className="grid grid-cols-[1fr_auto_8rem] items-center gap-4 py-2">
      <span className="truncate">{post ? <PostTitle post={post} /> : 'A post Agilitas Brand Intelligence has no details for'}</span><Count value={tone.items} href={links.comments({ post: id })} label="comments on this post" />
      <ToneBar tally={tone} label="This post" href={(sentiment) => links.comments({ post: id, sentiment })} /></li>; })}</ul></Section>}
    {people.length > 0 ? <div className="grid gap-5 lg:grid-cols-3">{list('Most active', people)}{list('Most positive', people.filter(({ positive }) => positive).sort((a, b) => b.positive - a.positive), 'positive')}{list('Most negative', people.filter(({ negative }) => negative).sort((a, b) => b.negative - a.negative), 'negative')}</div>
      : <Section title="Who comments most"><p className="text-sm text-slate-400">No usernames are saved for these comments. They appear after a refresh, when the Meta token has the <code>instagram_manage_comments</code> permission.</p></Section>}
  </>;
}

const taggedOrders = { newest: 'Newest', likes: 'Likes', comments: 'Comments', engagement: 'Engagement', followers: 'Followers' } as const;
export function InstagramTaggedPosts({ data, scope, links, sort }: { data: InstagramTagged; scope: { start: string; end: string }; links: Links; sort?: string }) {
  const { posts, tone, people, reading, hiddenLikes } = data;
  const order = sort && Object.hasOwn(taggedOrders, sort) ? sort as keyof typeof taggedOrders : 'newest';
  const status = !reading ? 'Agilitas Brand Intelligence has not read tagged posts for this handle yet.'
    : `Read ${time.format(new Date(reading.at))} IST.${reading.complete ? '' : ' Agilitas Brand Intelligence is still reading older posts of the last 90 days, so earlier figures can rise.'}`;
  if (!posts.length) return <Section title="Tagged posts"><p className="text-sm text-slate-400">No posts that tag this handle were found in this period. {status}</p></Section>;
  const items = (filters: Record<string, string | undefined> = {}) => links.comments({ interaction: 'tag', ...filters });
  const sorted = order === 'newest' ? posts : [...posts].sort((a, b) => (b[order] ?? -1) - (a[order] ?? -1));
  const byDay = Map.groupBy(posts, ({ publishedAt }) => istDay.format(publishedAt));
  const formats = [...Map.groupBy(posts, (post) => post.format ?? 'unknown')].sort((a, b) => b[1].length - a[1].length);
  const engagement = data.likes === null && data.comments === null ? null : (data.likes ?? 0) + (data.comments ?? 0);
  const list = (title: string, rows: typeof people, show: (person: typeof people[number]) => React.ReactNode) => <Section title={title}><ul className="space-y-1.5 text-sm">{rows.slice(0, 10).map((person) =>
    <li key={person.name} className="flex justify-between gap-3"><span className="truncate">@{person.name}</span>{show(person)}</li>)}</ul></Section>;
  return <>
    <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatLink label="Tagged posts" value={fmt(posts.length)} href={items()} note={formats.map(([format, group]) => `${fmt(group.length)} ${instagramFormatLabels[format]}`).join(', ')} />
      <StatLink label="People" value={fmt(people.length)} note="Accounts that tagged the brand" />
      <StatLink label="Likes and comments" value={fmt(engagement)} note={`${fmt(data.likes)} likes, ${fmt(data.comments)} comments${hiddenLikes ? `. ${fmt(hiddenLikes)} posts hide their likes` : ''}`} />
      <StatLink label="Posts per person" value={people.length ? (posts.length / people.length).toFixed(1) : '—'} />
    </div>
    <Section className="mb-5" title="Tone of the captions"><ToneBar tally={tone} label="Tagged posts" legend href={(sentiment) => items({ sentiment })} /></Section>
    <div className="mb-5"><InstagramDailyChart title="Tagged posts by day" rows={calendar(scope).map((key) => { const group = byDay.get(key) ?? []; return { day: key, values: { posts: group.length, engagement: group.reduce((sum, post) => sum + (post.engagement ?? 0), 0) } }; })}
      views={[{ id: 'posts', label: 'Posts', series: [{ key: 'posts', label: 'Posts', color: colors.blue }] }, { id: 'engagement', label: 'Engagement', note: 'Likes and comments so far, on the day the post was published.', series: [{ key: 'engagement', label: 'Engagement', color: colors.blue }] }]} /></div>
    <div className="mb-5 grid gap-5 lg:grid-cols-2">
      {list('Tagged the brand most', [...people].sort((a, b) => b.posts - a.posts || (b.engagement ?? 0) - (a.engagement ?? 0)), (person) => <Count value={person.posts} href={items({ author: person.name })} label={`posts by ${person.name}`} />)}
      {list('Most likes and comments', [...people].sort((a, b) => (b.engagement ?? 0) - (a.engagement ?? 0)), (person) => <span className="tabular-nums">{fmt(person.engagement)}</span>)}
    </div>
    <Section title="Posts that tag the brand" note={`${status} Likes and comments are from the last time Agilitas Brand Intelligence read the post. Followers, following and total posts describe the person, are read weekly. Meta does not share them for personal accounts.`} action={posts.length > 50 && <Link href={items()} className={link}>All {fmt(posts.length)} posts</Link>}>
      <nav aria-label="Order" className="mb-2 flex flex-wrap gap-1 text-sm">{(Object.keys(taggedOrders) as (keyof typeof taggedOrders)[]).map((key) => <Link key={key} href={links.view('tagged', { sort: key === 'newest' ? undefined : key })}
        aria-current={order === key ? 'page' : undefined} className={`rounded-md px-3 py-1.5 ${order === key ? 'bg-sky-500/20 text-sky-200' : 'bg-white/5 text-slate-300'}`}>{taggedOrders[key]}</Link>)}</nav>
      <dl className="mb-3 grid gap-x-6 gap-y-1 text-xs text-slate-400 lg:grid-cols-3">{(Object.keys(tagSignals) as TagSignal[]).map((signal) => <div key={signal}>
        <dt className="inline font-medium text-slate-200">{tagSignals[signal].label}: {fmt(data.foundBy[signal])}</dt><dd className="inline"> · {tagSignals[signal].note}</dd></div>)}</dl>
      <div className="overflow-x-auto"><table className="w-full text-sm"><thead className={heads}><tr><th scope="col" className="py-2 pr-3 text-left font-medium">Post</th><th scope="col" className="px-2 text-left font-medium">By</th><th scope="col" className="px-2 text-left font-medium">Found by</th>
        {['Followers', 'Following', 'Total posts', 'Likes', 'Comments', 'Engagement'].map((name) => <th key={name} scope="col" className="px-2 text-right font-medium">{name}</th>)}<th scope="col" className="pl-3 text-left font-medium">Tone</th></tr></thead>
        <tbody className="divide-y divide-white/5">{sorted.slice(0, 50).map((post) => <tr key={post.id} className="align-top">
          <th scope="row" className="min-w-64 py-2 pr-3 text-left font-normal"><span className="line-clamp-2"><PostTitle post={{ title: post.caption || 'No caption', url: post.url ?? null }} /></span>
            <span className="block text-xs text-slate-400">{time.format(post.publishedAt)} · {instagramFormatLabels[post.format ?? 'unknown']}</span></th>
          <td className="px-2 py-2">{post.author ? `@${post.author}` : '—'}</td>
          <td className="px-2 py-2 text-xs text-slate-300">{post.foundBy.map((signal) => <span key={signal} className="block whitespace-nowrap">{tagSignals[signal].label}</span>)}</td>
          {post.followers === null ? <td colSpan={3} className="px-2 py-2 text-center text-xs text-slate-400">{post.profileRead ? 'Not shared by Meta' : 'Not read yet'}</td>
            : [post.followers, post.following, post.authorPosts].map((value, index) => <td key={index} className="px-2 py-2 text-right tabular-nums">{fmt(value)}</td>)}<td className="px-2 py-2 text-right tabular-nums">{fmt(post.likes)}</td><td className="px-2 py-2 text-right tabular-nums">{fmt(post.comments)}</td>
          <td className="px-2 py-2 text-right tabular-nums">{fmt(post.engagement)}</td><td className="py-2 pl-3 text-xs capitalize text-slate-300">{post.sentiment === 'unclassified' ? 'Not classified' : post.sentiment}</td></tr>)}</tbody></table></div>
    </Section>
  </>;
}
