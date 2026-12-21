import Link from 'next/link';
import type { youtubeBrandVideos, youtubeChannelGeography, youtubeVideoGeography, youtubeVideos } from '@/lib/db/schema';
import { availableIn, HOME, nameOf, SEGMENTS, STATUSES, type Evidence } from '@/lib/youtube/geography';
import { CATEGORIES, type Category } from '@/lib/youtube/relevance';
import { correctGeography, reviewVideo } from './actions';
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
  const tabs = [['/youtube', 'Videos'], ['/youtube/geography', 'Geography'], ['/youtube/health', 'Collection health'], ['/youtube/setup', 'Setup']];
  return <nav aria-label="YouTube pages" className="mb-5 flex gap-1 border-b border-white/10">
    {tabs.map(([href, label]) => <Link key={href} href={href} aria-current={here === href ? 'page' : undefined}
      className={`-mb-px border-b-2 px-3 py-2 text-sm ${here === href ? 'border-sky-400 text-slate-100' : 'border-transparent text-slate-400 hover:text-slate-200'}`}>{label}</Link>)}
  </nav>;
}

/** YouTube asks every app showing its data to name it as the source and link its terms. */
export function Attribution() {
  return <p className="mt-6 text-xs text-slate-500">
    Videos, channels, figures and comments come from YouTube, through the YouTube Data API. The kind of video, its relevance and its geography are worked out by this app, not by YouTube.
    {' '}<a className="underline" href="https://www.youtube.com/t/terms" target="_blank" rel="noreferrer">YouTube Terms of Service</a>
    {' · '}<a className="underline" href="https://policies.google.com/privacy" target="_blank" rel="noreferrer">Google Privacy Policy</a>
  </p>;
}

type Creator = typeof youtubeChannelGeography.$inferSelect | null;
type Market = typeof youtubeVideoGeography.$inferSelect | null;
const LEVELS: Record<string, string> = { declared: 'self-declared', high: 'high confidence', medium: 'medium confidence', low: 'low confidence', manual: 'set by hand' };
const METHODS: Record<string, string> = { declared: 'the channel’s own statement', rules: 'rules', hybrid: 'rules and AI', manual: 'by hand', none: 'nothing to go on' };

/** One verdict: what it is, how sure, and each sign behind it. */
export function GeoVerdict({ title, geo }: { title: string; geo: Creator | Market }) {
  return <div className="min-w-0 flex-1 basis-72">
    <h3 className="text-xs font-semibold text-slate-300">{title}</h3>
    {!geo ? <p className="text-sm text-slate-400">Not classified yet.</p> : <>
      <p className="text-sm text-slate-100">{STATUSES[geo.status]}{geo.country && geo.country !== HOME ? `: ${nameOf(geo.country)}` : ''}{LEVELS[geo.level] && <span className="text-slate-400"> · {LEVELS[geo.level]}</span>}{geo.score !== null && <span className="text-slate-400"> · score {geo.score.toFixed(2)}</span>}</p>
      <p className="text-xs text-slate-400">{geo.explanation}</p>
      {geo.evidence.length > 0 && <ul className="mt-1 space-y-0.5 text-xs text-slate-300">{geo.evidence.map((entry: Evidence, i) => <li key={i} className="break-words">{nameOf(entry.country)}, {entry.strength}: {entry.text}</li>)}</ul>}
      <p className="mt-1 text-xs text-slate-500">{geo.method === 'manual' ? 'Set' : 'Worked out from'} {METHODS[geo.method] ?? geo.method}, {geo.version}, {stamp.format(geo.classifiedAt)}.{geo.score !== null && ' The score adds up evidence; it is not a measured probability.'}</p></>}
  </div>;
}

/** A person's correction. It stays until someone clears it. */
export function CorrectGeography({ projectId, kind, id, geo }: { projectId: number; kind: 'video' | 'channel'; id: string; geo: Creator | Market }) {
  const label = kind === 'video' ? 'This video is for' : 'This channel is in';
  return <ActionForm key={`${geo?.manual}${geo?.country}${geo?.status}`} action={correctGeography} className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
    <input type="hidden" name="projectId" value={projectId} /><input type="hidden" name="kind" value={kind} /><input type="hidden" name="id" value={id} />
    <label>{label} <input name="country" required defaultValue={geo?.country ?? ''} list="geo-countries" placeholder="IN, US, unknown" className={`${field} w-32 py-1 text-xs`} /></label>
    <datalist id="geo-countries"><option value="IN">India</option><option value="abroad">Abroad, not India</option><option value="unknown">Cannot be told</option></datalist>
    <button className={`${button} py-1 text-xs`}>Save</button>
    {geo?.manual && <button name="intent" value="clear" formNoValidate className="text-sky-300 hover:underline">Go back to the rules</button>}
  </ActionForm>;
}

export function VideoRow({ video, link, detailHref, groups, canEdit, open, geo, creator, mention }: {
  geo: Market; creator: Creator; mention: { sentiment: string | null; topics: string[] | null } | null; video: typeof youtubeVideos.$inferSelect; link: typeof youtubeBrandVideos.$inferSelect; detailHref: string; groups: Map<number, string>; canEdit: boolean; open?: boolean;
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
        {video.channelId ? <><Link className="text-slate-300 hover:underline" href={`/youtube/channel/${video.channelId}`}>{video.channelTitle ?? 'Channel'}</Link>{' '}
          (<a className="hover:underline" href={`https://www.youtube.com/channel/${video.channelId}`} target="_blank" rel="noreferrer">on YouTube</a>)</> : video.channelTitle}
        {' · '}{stamp.format(video.publishedAt)}{length(video.durationSeconds) && ` · ${length(video.durationSeconds)}`}{video.liveStatus && video.liveStatus !== 'none' && ` · ${video.liveStatus}`}
      </p>
      <p className="mt-0.5 text-xs text-slate-300">{full(video.views)} views · {full(video.likes)} likes · {full(video.comments)} comments <span className="text-slate-500">as of {stamp.format(video.refreshedAt)}</span>{mention?.sentiment && <> · sentiment {mention.sentiment}</>}</p>
      <p className="mt-1 text-xs text-slate-400">
        <span className={`mr-1.5 rounded px-1.5 py-0.5 ${link.relevant ? 'bg-sky-500/15 text-sky-200' : 'bg-white/5 text-slate-300'}`}>{CATEGORIES[link.category as Category] ?? link.category}</span>
        {link.reason}
      </p>
      <p className="mt-1 text-xs text-slate-400"><span className="mr-1.5 rounded bg-white/5 px-1.5 py-0.5 text-slate-200">{SEGMENTS[geo?.segment ?? 'unknown']}</span>
        Channel: {creator ? `${STATUSES[creator.status]}${creator.country && creator.country !== HOME ? ` (${nameOf(creator.country)})` : ''}` : 'not read yet'}. Content: {geo ? `${STATUSES[geo.status]}${geo.country && geo.country !== HOME ? ` (${nameOf(geo.country)})` : ''}` : 'not classified yet'}.
        {!open && geo && geo.evidence.length > 0 && ` ${geo.evidence.slice(0, 2).map(({ text }) => text).join('. ')}.`}</p>
      {((video.tags?.length ?? 0) > 0 || (mention?.topics?.length ?? 0) > 0) && <p className="mt-1 text-xs text-slate-500">{(mention?.topics?.length ?? 0) > 0 && `Topics: ${mention!.topics!.join(', ')}. `}{(video.tags?.length ?? 0) > 0 && <>Tags: {video.tags!.slice(0, open ? 60 : 6).map((tag, i) => <span key={i}>{i > 0 && ', '}<Link className="hover:text-sky-300 hover:underline" href={`/youtube?${new URLSearchParams({ topic: tag.toLowerCase().replace(/^#/, '') })}#videos`}>{tag}</Link></span>)}</>}</p>}
      {open && <div className="mt-3 flex flex-wrap gap-6 border-t border-white/10 pt-3"><GeoVerdict title="Channel country" geo={creator} /><GeoVerdict title="Who the content is for" geo={geo} />
        <div className="min-w-0 flex-1 basis-72 text-xs text-slate-400"><h3 className="font-semibold text-slate-300">Other facts from YouTube</h3>
          <p>Can be watched in India: {(({ true: 'yes', false: 'no' } as Record<string, string>)[String(availableIn(HOME, video))]) ?? 'not read yet'}. This says nothing about who made it.</p>
          <p>Recorded in: {geo?.recordingCountry ? nameOf(geo.recordingCountry) : video.recordingPlace ?? (video.recordingLatitude !== null ? `${video.recordingLatitude}, ${video.recordingLongitude}` : video.statusReadAt ? 'not given by the uploader' : 'not read yet')}</p>
          <p>Audio language: {video.audioLanguage ?? 'not given'}. Text language: {video.defaultLanguage ?? 'not given'}. Visibility: {video.privacy ?? 'not read yet'}.</p></div></div>}
      {open && canEdit && <div className="mt-3"><CorrectGeography projectId={link.projectId} kind="video" id={video.videoId} geo={geo} /></div>}
      <p className="mt-1 text-xs text-slate-500">
        First found {stamp.format(link.firstSeenAt)}, {lag(video.publishedAt, link.firstSeenAt)}, by {link.sources.map((source) => FOUND[source] ?? source).join(', ')}. Seen {link.timesSeen} {link.timesSeen === 1 ? 'time' : 'times'}.
        {link.matchedTerms.length > 0 && ` Matched words: ${link.matchedTerms.join(', ')}.`}{names.length > 0 && ` Keyword groups: ${names.join(', ')}.`}{!open && <> <Link href={detailHref} className="text-sky-300 hover:underline">Details and comments</Link></>}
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
