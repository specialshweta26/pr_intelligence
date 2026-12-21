import Link from 'next/link';
import { desc, inArray } from 'drizzle-orm';
import { EmptyState, KpiCard, PageHeader } from '@/components/ui';
import { brandName } from '@/lib/brand-name';
import { getProjects } from '@/lib/data';
import { getDb } from '@/lib/db';
import { youtubeBrandSettings, youtubeErrorLogs } from '@/lib/db/schema';
import { queueEnabled } from '@/lib/queue';
import { editorOf } from '@/lib/youtube/access';
import { lastSuccess } from '@/lib/youtube/jobs';
import { nextQuotaReset, quotaBlockedUntil, quotaUsed } from '@/lib/youtube/quota';
import { backfillDaysLeft, CELL, collectionTotals, coverage, dayDetail, recentDays, type CellState } from '@/lib/youtube/report';
import { channelsWaiting, classificationWaiting } from '@/lib/youtube/enrich';
import { geographyCoverage, quotaBreakdown } from '@/lib/youtube/geo-report';
import { nameOf } from '@/lib/youtube/geography';
import { youtubeSettings } from '@/lib/youtube/settings';
import { nextScheduled } from '@/lib/youtube/windows';
import { runJob } from '../actions';
import { ActionForm } from '../action-form';
import { Attribution, button, dayName, full, stamp, YoutubeTabs } from '../parts';

export const metadata = { title: 'YouTube collection' };
export const dynamic = 'force-dynamic';

/** Each state has its own mark as well as a colour. */
const LOOK: Record<CellState, [string, string]> = {
  done: ['✓', 'bg-emerald-500/25 text-emerald-200'], running: ['▸', 'bg-sky-500/30 text-sky-100'], pending: ['·', 'bg-white/5 text-slate-400'], partial: ['◐', 'bg-amber-500/25 text-amber-200'],
  failed: ['✕', 'bg-rose-500/30 text-rose-100'], quota: ['⏸', 'bg-violet-500/25 text-violet-200'], recheck: ['↻', 'bg-emerald-500/15 text-emerald-200'], none: ['', 'bg-transparent border border-white/10 text-slate-500'],
};
const STATUS: Record<string, string> = { pending: 'Waiting', running: 'Running', done: 'Done', partial: 'Partly collected', split: 'Split into shorter windows', failed: 'Failed', quota: 'Waiting for quota', skipped: 'Covered by a later one' };
const KIND: Record<string, string> = { daily: 'Scheduled', manual: 'By hand', backfill: 'Backfill', reconcile: 'Recheck', worldwide: 'Worldwide' };
const KIND_NAMES: Record<string, string> = { ...KIND, other: 'Refreshing and channel details' };
const ENDPOINTS: Record<string, string> = { search: 'Searches', videos: 'Video details', channels: 'Channel details', playlistItems: 'Channel uploads', commentThreads: 'Comments', comments: 'Replies' };

export default async function YoutubeHealthPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [projects, params, settings] = await Promise.all([getProjects(), searchParams, youtubeSettings()]);
  const db = await getDb();
  const ids = projects.map(({ id }) => id);
  const brands = ids.length ? (await db.select().from(youtubeBrandSettings).where(inArray(youtubeBrandSettings.projectId, ids))).toSorted((a, b) => b.priority - a.priority) : [];
  if (!brands.length) return <div><PageHeader title="YouTube collection" /><YoutubeTabs here="/youtube/health" /><EmptyState message="No brand is set up for YouTube yet. Open Setup to add keywords and start." /></div>;
  const read = (name: string) => typeof params[name] === 'string' ? params[name] as string : undefined;
  const range = [30, 45, 90, 180, 365].includes(Number(read('range'))) ? Number(read('range')) : 90;
  const days = recentDays(range);
  const name = new Map(projects.map((project) => [project.id, brandName(project.name)]));
  const active = brands.map(({ projectId }) => projectId);
  const [matrix, totals, used, blocked, last, errors, geo, enriching, classifying, spent] = await Promise.all([
    coverage(active, days, settings.termsPerSearch), collectionTotals(active, settings.lateHours), quotaUsed(), quotaBlockedUntil(), lastSuccess(), db.select().from(youtubeErrorLogs).orderBy(desc(youtubeErrorLogs.at)).limit(15),
    geographyCoverage(active), channelsWaiting(), classificationWaiting(), quotaBreakdown(),
  ]);
  const sum = (test: (row: (typeof totals.windows)[number]) => boolean) => totals.windows.filter(test).reduce((all, { n }) => all + n, 0);
  const backfill = sum(({ kind }) => kind === 'backfill');
  const waiting = sum(({ kind, status }) => kind === 'backfill' && ['pending', 'quota', 'running'].includes(status));
  const truncated = sum(({ status }) => status === 'partial');
  const failed = sum(({ status }) => status === 'failed');
  const finished = totals.windows.filter(({ kind, status }) => kind === 'backfill' && !['pending', 'quota', 'running'].includes(status));
  const calls = finished.reduce((all, { pages }) => all + pages, 0) / (backfill - waiting || 1);
  const left = backfillDaysLeft(waiting, settings, calls);
  const seenAgain = totals.brands.reduce((all, row) => all + row.seenAgain, 0);
  const next = nextScheduled(settings.schedule);
  const cell = { brand: Number(read('cell')), day: read('day')?.match(/^\d{4}-\d{2}-\d{2}$/)?.[0] };
  const chosen = cell.day && active.includes(cell.brand) ? { windows: await dayDetail(cell.brand, cell.day), editor: await editorOf(cell.brand) } : null;
  const windowErrors = chosen?.windows.length ? await db.select().from(youtubeErrorLogs).where(inArray(youtubeErrorLogs.windowId, chosen.windows.map(({ window }) => window.id))).orderBy(desc(youtubeErrorLogs.at)).limit(20) : [];

  return <div className="space-y-6">
    <div><PageHeader title="YouTube collection" subtitle="What has been searched, day by day, and what is still to come" /><YoutubeTabs here="/youtube/health" />
      {!settings.enabled && <p className="panel p-4 text-sm text-amber-200">Collection is switched off. <Link href="/youtube/setup" className="underline">Switch it on in Setup.</Link></p>}
      {settings.enabled && !queueEnabled() && <p className="panel p-4 text-sm text-amber-200">Collection needs the Postgres queue and its worker, which this installation does not run.</p>}</div>

    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <KpiCard label="Backfill" value={backfill ? `${Math.round(100 * (backfill - waiting) / backfill)}%` : '—'} hint={backfill ? `${full(backfill - waiting)} of ${full(backfill)} searches finished; crowded days add more` : 'Not started'} />
      <KpiCard label="Backfill done in" value={left === null ? 'Never' : left === 0 ? '—' : `about ${left} ${left === 1 ? 'day' : 'days'}`} hint={left === null ? 'the reserve leaves no searches for it' : `at ${full(settings.searchesPerDay - settings.reservedSearches)} searches a day${calls > 1 ? `, ${calls.toFixed(1)} for each day searched` : ''}`} />
      <KpiCard label="Searches used today" value={`${full(used.search)} of ${full(settings.searchesPerDay)}`} hint={`${full(Math.max(0, settings.reservedSearches - used.scheduled))} still kept for the schedule`} />
      <KpiCard label="Other units used today" value={`${full(used.general)} of ${full(settings.unitsPerDay)}`} hint={`Starts again ${stamp.format(nextQuotaReset())}`} />
      <KpiCard label="Videos" value={full(totals.unique)} hint={`${full(totals.brands.reduce((all, row) => all + row.relevant, 0))} relevant, counted per brand`} />
      <KpiCard label="Duplicates avoided" value={full(seenAgain)} hint="times a stored video was found again" />
      <KpiCard label="Found late" value={full(totals.brands.reduce((all, row) => all + row.late, 0))} hint={`more than ${settings.lateHours} h after publishing`} />
      <KpiCard label="Geography known" value={geo.videos ? `${Math.round(100 * (geo.classified - geo.unknown - geo.conflict) / geo.videos)}%` : '—'} hint={`${full(geo.unknown)} unknown, ${full(geo.conflict)} conflicting, ${full(geo.byHand)} set by hand, of ${full(geo.videos)} relevant`} href="/youtube/geography" />
      <KpiCard label="Waiting for channel details" value={full(enriching)} hint="channels; 50 are read for one unit" />
      <KpiCard label="Waiting for geography" value={full(classifying)} hint="videos, done at the next run" />
      <KpiCard label="Cut short" value={full(truncated)} hint="searches with more results than YouTube would list" />
      <KpiCard label="Failed searches" value={full(failed)} hint={blocked ? `YouTube’s quota is used up until ${stamp.format(blocked)}` : `Last success ${last ? stamp.format(new Date(last)) : 'never'}. Next run ${next ? stamp.format(next) : 'not scheduled'}`} />
    </section>

    <section className="panel p-4">
      <div className="mb-3 flex flex-wrap items-center gap-2"><h2 className="mr-2 text-sm font-semibold">Coverage by brand and day</h2>
        {[30, 45, 90, 180, 365].map((n) => <Link key={n} href={`/youtube/health?range=${n}`} className={`rounded-full border px-2.5 py-0.5 text-xs ${n === range ? 'border-sky-400 text-sky-100' : 'border-white/15 text-slate-300'}`}>{n} days</Link>)}</div>
      <div className="overflow-x-auto pb-2"><table className="border-separate border-spacing-0.5 text-center text-xs">
        <thead><tr><th className="sticky left-0 z-10 bg-[var(--panel)] pr-3 text-left font-medium text-slate-400">Brand</th>{days.map((day, i) => <th key={day} className="min-w-5 whitespace-nowrap text-left font-normal text-slate-500">{i % 7 === 0 ? <span className="block w-0">{dayName(day)}</span> : null}</th>)}</tr></thead>
        <tbody>{brands.map(({ projectId, active: on }) => <tr key={projectId}><th className="sticky left-0 z-10 whitespace-nowrap bg-[var(--panel)] pr-3 text-left font-medium text-slate-200">{name.get(projectId)}{!on && ' (off)'}</th>
          {days.map((day) => { const state = matrix.get(projectId)?.get(day) ?? 'none'; const [mark, tone] = LOOK[state]; const label = `${name.get(projectId)}, ${dayName(day)}: ${CELL[state]}`;
            return <td key={day} className="p-0"><Link href={`/youtube/health?range=${range}&cell=${projectId}&day=${day}#day`} title={label} aria-label={label} className={`grid size-5 place-items-center rounded ${tone} ${cell.brand === projectId && cell.day === day ? 'ring-2 ring-white' : 'hover:ring-1 hover:ring-white/60'}`}>{mark}</Link></td>; })}</tr>)}</tbody></table></div>
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-400">{(Object.keys(CELL) as CellState[]).map((state) => <li key={state} className="flex items-center gap-1.5"><span aria-hidden className={`grid size-4 place-items-center rounded ${LOOK[state][1]}`}>{LOOK[state][0]}</span>{CELL[state]}</li>)}</ul>
      <p className="mt-2 text-xs text-slate-500">“Completed” means every search with today’s keywords was read to its last page for that day. YouTube does not promise to list every matching video, so some can still be missing; rechecks look for them.</p>
    </section>

    <section className="panel p-4"><h2 className="text-sm font-semibold">What used today’s quota</h2>
      <p className="mb-3 mt-1 text-xs text-slate-400">Calls to YouTube since the quota day began. A search counts against the search limit; every other call is one unit.</p>
      {spent.endpoints.length ? <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-4">{([['By endpoint', spent.endpoints.map((row) => ({ ...row, label: ENDPOINTS[row.label] ?? row.label }))], ['By brand', spent.brands.map((row) => ({ ...row, label: name.get(Number(row.label)) ?? (row.label === '0' ? 'Shared by all brands' : 'Another brand') }))],
        ['By job', spent.kinds.map((row) => ({ ...row, label: KIND_NAMES[row.label] ?? row.label }))], ['Searches by keywords', spent.words]] as const).map(([title, rows]) => <div key={title} className="min-w-0"><h3 className="mb-1 text-xs font-semibold text-slate-300">{title}</h3>
          {rows.length ? <ul className="space-y-1 text-sm">{rows.map((row) => <li key={row.label} className="flex justify-between gap-3"><span className="truncate text-slate-300" title={row.label}>{row.label}</span><span className="tabular-nums text-slate-400">{full(row.calls)}</span></li>)}</ul> : <p className="text-sm text-slate-400">None.</p>}</div>)}</div> : <p className="text-sm text-slate-400">No call recorded yet today.</p>}</section>

    {chosen && cell.day && <section id="day" className="panel overflow-x-auto p-4">
      <div className="mb-3 flex flex-wrap items-center gap-3"><h2 className="text-sm font-semibold">{name.get(cell.brand)}, {dayName(cell.day)}</h2>
        <Link className="text-sm text-sky-300 hover:underline" href={`/youtube?${new URLSearchParams({ rs: '1', brand: String(cell.brand), period: 'custom', start: cell.day, end: cell.day })}#videos`}>Videos published that day</Link>
        {chosen.editor && <ActionForm action={runJob} className="ml-auto flex flex-wrap items-center gap-2"><input type="hidden" name="projectId" value={cell.brand} /><input type="hidden" name="day" value={cell.day} /><input type="hidden" name="start" value={cell.day} />
          <button name="intent" value="retry" className={button}>Retry what failed</button><button name="intent" value="recheck" className={button}>Search this day again</button></ActionForm>}</div>
      {chosen.windows.length ? <table className="w-full min-w-[820px] text-left text-sm"><thead className="text-xs text-slate-400"><tr>{['Window (IST)', 'Why', 'Search', 'Country', 'Order', 'State', 'Pages', 'Results', 'New videos', 'Note'].map((head) => <th key={head} className="py-1 pr-3 font-medium">{head}</th>)}</tr></thead>
        <tbody className="divide-y divide-white/10">{chosen.windows.map(({ window, kind }) => <tr key={window.id} className="align-top text-slate-300"><td className="py-1.5 pr-3 text-xs">{stamp.format(window.startAt)} –<br />{stamp.format(window.endAt)}</td><td className="pr-3">{KIND[kind] ?? kind}{window.priority === 5 && ', extra'}</td>
          <td className="max-w-[300px] break-words pr-3 text-xs">{window.query}</td><td className="pr-3">{window.channelId ? '—' : window.region ? nameOf(window.region) : 'Worldwide'}</td><td className="pr-3">{window.orderBy}</td><td className="pr-3">{STATUS[window.status] ?? window.status}</td><td className="pr-3">{window.pages}</td><td className="pr-3">{window.results}</td><td className="pr-3">{window.newVideos}</td><td className="max-w-[240px] break-words text-xs text-slate-400">{window.error}{window.nextTryAt && ['failed', 'quota'].includes(window.status) ? ` Next try ${stamp.format(window.nextTryAt)}.` : ''}</td></tr>)}</tbody></table>
        : <p className="text-sm text-slate-400">No search has covered this day. Start a longer backfill in Setup, or search this day now.</p>}
      {windowErrors.length > 0 && <><h3 className="mt-4 text-xs font-semibold text-slate-300">YouTube’s errors for these searches</h3><ul className="mt-1 text-xs text-slate-400">{windowErrors.map((error) => <li key={error.id}>{stamp.format(error.at)} · {error.endpoint} · {error.reason}: {error.message}</li>)}</ul></>}
    </section>}

    <section className="panel p-4"><h2 className="mb-2 text-sm font-semibold">Latest errors from YouTube</h2>
      {errors.length ? <ul className="space-y-1 text-xs text-slate-400">{errors.map((error) => <li key={error.id}>{stamp.format(error.at)} · {error.endpoint} · {error.reason ?? error.status}: {error.message}</li>)}</ul> : <p className="text-sm text-slate-400">None.</p>}</section>
    <Attribution />
  </div>;
}
