import Link from 'next/link';
import type { youtubeBrandVideos, youtubeVideos } from '@/lib/db/schema';
import { CATEGORIES, type Category } from '@/lib/youtube/relevance';
import { reviewVideo } from './actions';
import { ActionForm } from './action-form';

export const field = 'rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-sm text-slate-100';
export const button = 'rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-sm text-slate-100 hover:bg-white/10';
export const primary = 'rounded-lg bg-sky-500/80 px-3 py-1.5 text-sm font-medium text-white hover:bg-sky-500';
export const stamp = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
export const dayName = (day: string) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
export const full = (n: number | null | undefined) => n == null ? '—' : n.toLocaleString('en-IN');
const lag = (from: Date, to: Date) => {
  const hours = Math.max(0, (to.getTime() - from.getTime()) / 3_600_000);
  return hours < 1 ? 'within an hour' : hours < 48 ? `${Math.round(hours)} h later` : `${Math.round(hours / 24)} days later`;
};
const FOUND: Record<string, string> = { backfill: 'backfill', daily: 'scheduled search', manual: 'manual search', reconcile: 'recheck', channel: 'watched channel', earlier: 'earlier collection' };
const length = (s: number | null) => s === null ? null : `${s >= 3600 ? `${Math.floor(s / 3600)}:` : ''}${String(Math.floor(s / 60) % 60).padStart(s >= 3600 ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`;

export function YoutubeTabs({ here }: { here: string }) {
  const tabs = [['/youtube', 'Videos'], ['/youtube/health', 'Collection health'], ['/youtube/setup', 'Setup']];
  return <nav aria-label="YouTube pages" className="mb-5 flex gap-1 border-b border-white/10">
    {tabs.map(([href, label]) => <Link key={href} href={href} aria-current={here === href ? 'page' : undefined}
      className={`-mb-px border-b-2 px-3 py-2 text-sm ${here === href ? 'border-sky-400 text-slate-100' : 'border-transparent text-slate-400 hover:text-slate-200'}`}>{label}</Link>)}
  </nav>;
}

/** YouTube asks every app showing its data to name it as the source and link its terms. */
export function Attribution() {
  return <p className="mt-6 text-xs text-slate-500">
    Videos, channels, figures and comments come from YouTube, through the YouTube Data API. The kind of video and its relevance are worked out by this app, not by YouTube.
    {' '}<a className="underline" href="https://www.youtube.com/t/terms" target="_blank" rel="noreferrer">YouTube Terms of Service</a>
    {' · '}<a className="underline" href="https://policies.google.com/privacy" target="_blank" rel="noreferrer">Google Privacy Policy</a>
  </p>;
}

export function VideoRow({ video, link, detailHref, groups, canEdit, open }: {
  video: typeof youtubeVideos.$inferSelect; link: typeof youtubeBrandVideos.$inferSelect; detailHref: string; groups: Map<number, string>; canEdit: boolean; open?: boolean;
}) {
  const names = link.matchedGroups.map((id) => groups.get(id)).filter(Boolean);
  return <article className="flex gap-3 py-3">
    <a href={`https://www.youtube.com/watch?v=${video.videoId}`} target="_blank" rel="noreferrer" className="shrink-0" aria-label={`Watch on YouTube: ${video.title}`}>
      {/* eslint-disable-next-line @next/next/no-img-element -- YouTube's own thumbnail, shown from YouTube and not copied */}
      {video.thumbnail ? <img src={video.thumbnail} alt="" width={144} height={81} loading="lazy" className="h-[81px] w-36 rounded object-cover" /> : <span className="block h-[81px] w-36 rounded bg-white/5" />}
    </a>
    <div className="min-w-0 flex-1">
      <a href={`https://www.youtube.com/watch?v=${video.videoId}`} target="_blank" rel="noreferrer" className="font-medium text-slate-100 hover:underline">{video.title}</a>
      <p className="mt-0.5 text-xs text-slate-400">
        {video.channelId ? <a className="hover:underline" href={`https://www.youtube.com/channel/${video.channelId}`} target="_blank" rel="noreferrer">{video.channelTitle}</a> : video.channelTitle}
        {' · '}{stamp.format(video.publishedAt)}{length(video.durationSeconds) && ` · ${length(video.durationSeconds)}`}{video.liveStatus && video.liveStatus !== 'none' && ` · ${video.liveStatus}`}
      </p>
      <p className="mt-0.5 text-xs text-slate-300">{full(video.views)} views · {full(video.likes)} likes · {full(video.comments)} comments</p>
      <p className="mt-1 text-xs text-slate-400">
        <span className={`mr-1.5 rounded px-1.5 py-0.5 ${link.relevant ? 'bg-sky-500/15 text-sky-200' : 'bg-white/5 text-slate-300'}`}>{CATEGORIES[link.category as Category] ?? link.category}</span>
        {link.reason}
      </p>
      <p className="mt-1 text-xs text-slate-500">
        First found {stamp.format(link.firstSeenAt)}, {lag(video.publishedAt, link.firstSeenAt)}, by {link.sources.map((source) => FOUND[source] ?? source).join(', ')}. Seen {link.timesSeen} {link.timesSeen === 1 ? 'time' : 'times'}.
        {names.length > 0 && ` Keyword groups: ${names.join(', ')}.`}{!open && <> <Link href={detailHref} className="text-sky-300 hover:underline">Details and comments</Link></>}
      </p>
      {canEdit && (link.review === 'pending' || open) && <ActionForm action={reviewVideo} className="mt-2 flex flex-wrap items-center gap-2">
        <input type="hidden" name="projectId" value={link.projectId} /><input type="hidden" name="videoId" value={video.videoId} />
        <label className="text-xs text-slate-400">{link.review === 'pending' ? 'Unsure. What is it? ' : 'Correct it: '}
          <select name="category" defaultValue={link.category} className={`${field} py-1 text-xs`}>{Object.entries(CATEGORIES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <button className={`${button} py-1 text-xs`}>Save</button>
      </ActionForm>}
    </div>
  </article>;
}
