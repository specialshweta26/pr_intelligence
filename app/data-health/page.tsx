import { youtubeAnalysisOff } from '@/lib/youtube/jobs';
import { and, eq, gte, isNull, sql, ne } from 'drizzle-orm';
import { EmptyState, PageHeader } from '@/components/ui';
import { getCurrentProject } from '@/lib/data';
import { getDb, getMeta } from '@/lib/db';
import { mentions } from '@/lib/db/schema';
import { analysisStatusKey } from '@/lib/pipeline';
import { openRuns, queueEnabled, recentRuns, workerHeartbeatKey } from '@/lib/queue';
import { CATCH_UP_DAYS, cursorSummary, sourcePauses } from '@/lib/source-cursors';
import { sourceLabel } from '@/lib/source-label';

export const metadata = { title: 'Data health' };
export const dynamic = 'force-dynamic';

const DAY = 86_400_000;
const when = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
const day = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
const show = (at: Date | string | null | undefined) => at ? when.format(new Date(at)) : '—';

function ago(at: Date | string | null | undefined, now: number) {
  if (!at) return 'never';
  const minutes = Math.round((now - new Date(at).getTime()) / 60_000);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
}

function duration(from: Date | null, to: Date | null) {
  if (!from || !to) return '—';
  const seconds = Math.round((to.getTime() - from.getTime()) / 1000);
  return seconds < 90 ? `${seconds} s` : `${Math.round(seconds / 60)} min`;
}

const STATUS: Record<string, { label: string; tone: string }> = {
  queued: { label: 'Waiting', tone: 'text-slate-300' },
  collecting: { label: 'Collecting', tone: 'text-sky-300' },
  analysing: { label: 'Analysing', tone: 'text-sky-300' },
  done: { label: 'Done', tone: 'text-emerald-300' },
  partial: { label: 'Collected, analysis failed', tone: 'text-amber-300' },
  failed: { label: 'Failed', tone: 'text-rose-300' },
};

function Tile({ label, value, note, tone = 'text-slate-100' }: { label: string; value: string; note?: string; tone?: string }) {
  return <div className="panel p-4">
    <p className="text-xs uppercase tracking-wide text-slate-400">{label}</p>
    <p className={`mt-1 text-lg font-semibold ${tone}`}>{value}</p>
    {note && <p className="mt-1 text-xs text-slate-400">{note}</p>}
  </div>;
}

export default async function DataHealthPage() {
  const project = await getCurrentProject();
  if (!project) return <EmptyState message="Select a brand to see how its data is collected." />;
  const db = await getDb();
  const now = Date.now();
  const queued = queueEnabled();
  const since30 = new Date(now - 30 * DAY);
  const [sources, runs, open, heartbeat, analysis, [pending], perDay, perSource, pauses] = await Promise.all([
    cursorSummary(project.id),
    queued ? recentRuns(project.id) : Promise.resolve([]),
    queued ? openRuns() : Promise.resolve([]),
    getMeta<string>(workerHeartbeatKey),
    getMeta<{ ok: boolean; at: string; error?: string }>(analysisStatusKey(project.id)),
    db.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(mentions).where(and(eq(mentions.projectId, project.id), isNull(mentions.analyzedAt), await youtubeAnalysisOff(project.id) ? ne(mentions.source, 'youtube') : undefined)),
    db.select({ day: sql<string>`to_char(${mentions.publishedAt} AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD')`, n: sql<number>`count(*)`.mapWith(Number) })
      .from(mentions).where(and(eq(mentions.projectId, project.id), gte(mentions.publishedAt, since30))).groupBy(sql`1`),
    db.select({ source: mentions.source, n: sql<number>`count(*)`.mapWith(Number), latest: sql<Date | null>`max(${mentions.publishedAt})` })
      .from(mentions).where(and(eq(mentions.projectId, project.id), gte(mentions.publishedAt, new Date(now - 7 * DAY)))).groupBy(mentions.source),
    sourcePauses(),
  ]);
  const week = new Map(perSource.map((row) => [row.source, row]));
  const workerAlive = heartbeat && now - Date.parse(heartbeat) < 35 * 60_000;
  const last = runs.find((run) => run.trigger !== 'hashtags');
  const counts = new Map(perDay.map((row) => [row.day, row.n]));
  const emptyDays = Array.from({ length: 30 }, (_, i) => new Date(now - (29 - i) * DAY))
    .filter((date) => !counts.get(new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata' }).format(date)));
  const rows = [...sources].sort((a, b) => (a.oldestOk?.getTime() ?? 0) - (b.oldestOk?.getTime() ?? 0));

  return <div className="space-y-6">
    <PageHeader title="Data health" subtitle={`How ${project.name}'s data is collected: where each source stopped, what failed, and every refresh.`} />

    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Tile label="Worker" value={!queued ? 'Not used' : workerAlive ? 'Running' : 'Not seen'}
        tone={!queued ? 'text-slate-300' : workerAlive ? 'text-emerald-300' : 'text-rose-300'}
        note={!queued ? 'Refreshes run inside the app (no Postgres server).' : `Last checked in ${ago(heartbeat, now)}. It checks every 15 minutes.`} />
      <Tile label="Refreshes waiting or running" value={String(open.length)}
        note={open.length ? open.map((run) => `${run.name}: ${STATUS[run.status]?.label ?? run.status}`).join(', ') : 'Nothing in the queue.'} />
      <Tile label="Last refresh" value={last ? STATUS[last.status]?.label ?? last.status : '—'} tone={last ? STATUS[last.status]?.tone : undefined}
        note={last ? `${show(last.queuedAt)}${last.inserted !== null ? `, ${last.inserted} new mentions` : ''}` : 'No refresh recorded yet.'} />
      <Tile label="AI analysis" value={analysis ? (analysis.ok ? 'Working' : 'Failing') : '—'} tone={analysis ? (analysis.ok ? 'text-emerald-300' : 'text-amber-300') : undefined}
        note={`${pending.n.toLocaleString('en-IN')} mentions waiting for analysis.${analysis && !analysis.ok && analysis.error ? ` Last error: ${analysis.error}` : ''}`} />
    </section>

    <section className="panel overflow-x-auto p-4">
      <h2 className="text-sm font-semibold">Sources</h2>
      <p className="mb-3 mt-1 text-xs text-slate-400">
        Each source remembers when it last read each search term successfully. The next refresh asks only for what came after that,
        with two hours of overlap. A source that refuses every request (rate limit, timeout) is paused for six hours.
        Items a source gives without a publish date are left out, rather than dated the day they were found. A term never read, or a source off for a long time, catches up the last {CATCH_UP_DAYS} days where the source allows it
        (NewsAPI and NewsAPI.ai reach about a month back; Newsdata only gives the latest).
      </p>
      {rows.length ? <table className="w-full min-w-[760px] text-left text-sm">
        <thead className="text-xs text-slate-400"><tr>
          <th className="py-2 pr-3 font-medium">Source</th><th className="pr-3 font-medium">Last good read</th>
          <th className="pr-3 font-medium">Oldest term read</th><th className="pr-3 font-medium">Terms failing</th>
          <th className="pr-3 font-medium">Mentions, 7 days</th><th className="font-medium">Latest error</th>
        </tr></thead>
        <tbody className="divide-y divide-white/10">
          {rows.map((row) => {
            const behind = !row.oldestOk || now - row.oldestOk.getTime() > 2 * DAY;
            return <tr key={row.source} className="align-top">
              <td className="py-2 pr-3 text-slate-200">{sourceLabel(row.source)}</td>
              <td className="pr-3 text-slate-300">{ago(row.newestOk, now)}</td>
              <td className={`pr-3 ${behind ? 'text-amber-300' : 'text-slate-300'}`} title={show(row.oldestOk)}>{ago(row.oldestOk, now)}{behind && ' — will catch up'}</td>
              <td className={`pr-3 ${row.failing ? 'text-rose-300' : 'text-slate-300'}`}>{row.failing} of {row.terms}</td>
              <td className="pr-3 text-slate-300">{(week.get(row.source)?.n ?? 0).toLocaleString('en-IN')}</td>
              <td className="max-w-[360px] break-words text-xs text-slate-400">
                {pauses[row.source] && <span className="block text-amber-300">Paused until {show(pauses[row.source].until)}: it refused every request. It catches up when back.</span>}
                {row.error ?? (pauses[row.source] ? '' : '—')}
              </td>
            </tr>;
          })}
        </tbody>
      </table> : <p className="text-sm text-slate-400">No source has been read since resume points were added. They appear after the next refresh.</p>}
    </section>

    <section className="panel p-4">
      <h2 className="text-sm font-semibold">Days with nothing collected, last 30 days</h2>
      <p className="mt-2 text-sm text-slate-300">{emptyDays.length ? emptyDays.map((date) => day.format(date)).join(', ') : 'None: every day has mentions.'}</p>
    </section>

    {queued && <section className="panel overflow-x-auto p-4">
      <h2 className="mb-3 text-sm font-semibold">Refresh history</h2>
      {runs.length ? <table className="w-full min-w-[760px] text-left text-sm">
        <thead className="text-xs text-slate-400"><tr>
          <th className="py-2 pr-3 font-medium">Asked</th><th className="pr-3 font-medium">Kind</th><th className="pr-3 font-medium">Status</th>
          <th className="pr-3 font-medium">Collecting took</th><th className="pr-3 font-medium">New</th><th className="pr-3 font-medium">Analysed</th><th className="font-medium">Error</th>
        </tr></thead>
        <tbody className="divide-y divide-white/10">
          {runs.map((run) => <tr key={run.id} className="align-top">
            <td className="py-2 pr-3 text-slate-300">{show(run.queuedAt)}</td>
            <td className="pr-3 text-slate-300">{({ manual: 'Refresh now', daily: 'Daily', hashtags: 'Hashtags' } as Record<string, string>)[run.trigger] ?? run.trigger}</td>
            <td className={`pr-3 ${STATUS[run.status]?.tone ?? ''}`}>{STATUS[run.status]?.label ?? run.status}</td>
            <td className="pr-3 text-slate-300">{duration(run.startedAt, run.collectedAt ?? run.finishedAt)}</td>
            <td className="pr-3 text-slate-300">{run.inserted ?? '—'}</td>
            <td className="pr-3 text-slate-300">{run.analysed ?? '—'}</td>
            <td className="max-w-[360px] break-words text-xs text-slate-400">{run.error ?? ''}</td>
          </tr>)}
        </tbody>
      </table> : <p className="text-sm text-slate-400">No refresh has gone through the queue yet.</p>}
    </section>}
  </div>;
}
