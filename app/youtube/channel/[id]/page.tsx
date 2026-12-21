import Link from 'next/link';
import { and, desc, eq, like } from 'drizzle-orm';
import { EmptyState, PageHeader } from '@/components/ui';
import { brandName } from '@/lib/brand-name';
import { getCurrentProject, getProjects } from '@/lib/data';
import { getDb } from '@/lib/db';
import { youtubeAuditLogs } from '@/lib/db/schema';
import { editorOf } from '@/lib/youtube/access';
import { creatorProfile } from '@/lib/youtube/geo-report';
import { SEGMENTS } from '@/lib/youtube/geography';
import { videoList } from '@/lib/youtube/report';
import { youtubeSettings } from '@/lib/youtube/settings';
import { Attribution, CorrectGeography, full, GeoVerdict, stamp, VideoRow, YoutubeTabs } from '../../parts';

export const metadata = { title: 'YouTube creator' };
export const dynamic = 'force-dynamic';

export default async function CreatorPage({ params }: { params: Promise<{ id: string }> }) {
  const id = (await params).id.match(/^[\w-]{10,40}$/)?.[0];
  const [project, projects, settings] = await Promise.all([getCurrentProject(), getProjects(), youtubeSettings()]);
  const profile = id && project ? await creatorProfile(id, projects.map((entry) => entry.id)) : null;
  if (!id || !project || !profile || !profile.brands.length) return <><PageHeader title="YouTube creator" /><YoutubeTabs here="" /><EmptyState message="No relevant video of this channel is stored for your brands." /></>;
  const { channel, geo, brands, languages } = profile;
  const shown = brands.find((row) => row.projectId === project.id) ?? brands[0];
  const db = await getDb();
  const [list, editor, history] = await Promise.all([
    videoList(shown.projectId, { from: new Date(0), to: new Date(Date.now() + 86_400_000), by: 'published', channel: id }, settings.lateHours), editorOf(shown.projectId),
    db.select().from(youtubeAuditLogs).where(and(eq(youtubeAuditLogs.action, 'Channel country corrected'), like(youtubeAuditLogs.detail, `${id.replace(/_/g, '\\_')}:%`))).orderBy(desc(youtubeAuditLogs.at)).limit(10),
  ]);
  const nameOfBrand = (projectId: number) => brandName(projects.find((entry) => entry.id === projectId)?.name ?? '');
  return <div className="space-y-5">
    <div><PageHeader title={channel.title ?? 'YouTube creator'} subtitle="Where this channel is, why, and its videos about your brands" /><YoutubeTabs here="" />
      <p className="flex flex-wrap gap-4 text-sm"><a className="text-sky-300 hover:underline" href={`https://www.youtube.com/channel/${id}`} target="_blank" rel="noreferrer">Open the channel on YouTube</a><Link className="text-sky-300 hover:underline" href="/youtube/geography#creators">All creators by geography</Link></p></div>
    <section className="panel p-4">
      <div className="flex flex-wrap gap-6"><GeoVerdict title="Channel country" geo={geo} />
        <div className="min-w-0 flex-1 basis-72 text-sm text-slate-300"><h2 className="text-xs font-semibold text-slate-300">What the channel says</h2>
          <p>Stated country: {channel.missing ? 'the channel is no longer on YouTube' : channel.country ?? (channel.detailsReadAt ? 'none' : 'not read yet')}. Languages of its stored videos: {languages.map(({ language, n }) => `${language} (${n})`).join(', ')}.</p>
          {channel.description ? <p className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap break-words text-xs text-slate-400">{channel.description}</p> : <p className="mt-2 text-xs text-slate-400">No description.</p>}
          {channel.detailsReadAt && <p className="mt-2 text-xs text-slate-500">Read from YouTube {stamp.format(channel.detailsReadAt)}.</p>}</div></div>
      {editor && <div className="mt-3 border-t border-white/10 pt-3"><CorrectGeography projectId={shown.projectId} kind="channel" id={id} geo={geo} /><p className="mt-1 text-xs text-slate-500">Moves every stored video of this channel.</p></div>}
      {history.length > 0 && <><h2 className="mt-3 text-xs font-semibold text-slate-300">Corrections</h2><ul className="text-xs text-slate-400">{history.map((row) => <li key={row.id}>{stamp.format(row.at)} · {row.detail?.split(': ').slice(1).join(': ')}</li>)}</ul></>}
    </section>
    <section className="panel p-4"><h2 className="mb-2 text-sm font-semibold">Brands it covers</h2>
      <ul className="space-y-1 text-sm text-slate-300">{brands.map((row) => <li key={row.projectId}><Link className="text-sky-300 hover:underline" href={`/youtube?${new URLSearchParams({ rs: '1', brand: String(row.projectId), period: '90d', market: 'all', channel: id })}#videos`}>{nameOfBrand(row.projectId)}</Link>: {full(row.n)} relevant {row.n === 1 ? 'video' : 'videos'}, {stamp.format(row.first)} to {stamp.format(row.last)}. {row.segments.map((key) => SEGMENTS[key]).join(', ')}.</li>)}</ul></section>
    <section className="panel p-4"><h2 className="text-sm font-semibold">Videos about {nameOfBrand(shown.projectId)} ({full(list.total)}{list.total > list.rows.length ? `, the newest ${list.rows.length}` : ''})</h2>
      <div className="mt-2 divide-y divide-white/10">{list.rows.map((row) => <VideoRow key={row.video.videoId} {...row} detailHref={`/youtube?video=${row.video.videoId}&rs=1&brand=${shown.projectId}`} groups={new Map()} canEdit={Boolean(editor)} />)}</div></section>
    <Attribution />
  </div>;
}
