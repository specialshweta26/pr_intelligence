import { getDb, getMeta, setMeta } from '@/lib/db';
import { projects } from '@/lib/db/schema';
import { ingestProject } from '@/lib/ingest';
import { instagramWatchlistReportKey, type InstagramWatchlistReport } from '@/lib/instagram-watchlist';
import { runDueEditions } from '@/lib/periodic-report';
import { fullRefreshKey, pipelineRunning, runPipeline } from '@/lib/pipeline';
import { isHiddenBrand, portfolioHiddenKey } from '@/lib/portfolio';

const checkEvery = 15 * 60_000;
const retryAfter = 2 * 3_600_000;
const startHour = 7;
const hashtagsEvery = 3 * 3_600_000;
const running = globalThis as typeof globalThis & { agilitasDailyTimer?: NodeJS.Timeout; agilitasDailyBusy?: boolean };
const tryKey = (projectId: number) => `daily_refresh_try_p${projectId}`;

/** A job is due once a day from 07:00 IST. A failed or interrupted try waits two hours, so it cannot use up the AI and news allowance. */
export function refreshDue(now: Date, lastDone: string | null, lastTry: string | null) {
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata' }).format(now);
  const start = Date.parse(`${day}T${String(startHour).padStart(2, '0')}:00:00+05:30`);
  if (now.getTime() < start) return false;
  if (lastDone && Date.parse(lastDone) >= start) return false;
  return !lastTry || now.getTime() - Date.parse(lastTry) >= retryAfter;
}

async function shownBrands() {
  const [all, hidden] = await Promise.all([(await getDb()).select().from(projects).orderBy(projects.id), getMeta<number[]>(portfolioHiddenKey)]);
  return all.filter((entry) => !isHiddenBrand(entry, hidden));
}

/** Refresh every shown brand that is due, one after another. */
export async function refreshDueBrands(run: (projectId: number) => Promise<{ skipped: boolean }> = (projectId) => runPipeline({ full: true, projectId }), clock = () => new Date()) {
  const refreshed: string[] = [];
  for (const project of await shownBrands()) {
    const [done, tried] = await Promise.all([getMeta<string>(fullRefreshKey(project.id)), getMeta<string>(tryKey(project.id))]);
    if (!refreshDue(clock(), done, tried)) continue;
    await setMeta(tryKey(project.id), clock().toISOString());
    // One brand failing does not stop the next.
    try {
      const { skipped } = await run(project.id);
      console.log(`[daily] "${project.name}": ${skipped ? 'already being refreshed' : 'refreshed'}`);
      if (!skipped) refreshed.push(project.name);
    } catch (error) {
      console.error(`[daily] refresh failed for "${project.name}":`, error instanceof Error ? error.message : 'unknown error');
    }
  }
  return refreshed;
}

/** Meta gives only the last 24 hours of a hashtag, so each shown brand's hashtags are checked every three hours. */
export async function checkHashtags(run: (project: typeof projects.$inferSelect) => Promise<{ inserted: number }> = (project) => ingestProject(project, { hashtagsOnly: true }), clock = () => new Date()) {
  const checked: string[] = [];
  for (const project of await shownBrands()) {
    if (project.mode === 'upload' || project.mode === 'talkwalker') continue;
    const tryHashtagsKey = `hashtag_check_try_p${project.id}`;
    // A full refresh reads the hashtags too, and records it in the same report.
    const [report, tried] = await Promise.all([getMeta<InstagramWatchlistReport>(instagramWatchlistReportKey(project.id)), getMeta<string>(tryHashtagsKey)]);
    const last = Math.max(...[report?.at, tried].map((at) => at ? Date.parse(at) : 0));
    if (clock().getTime() - last < hashtagsEvery || await pipelineRunning(project.id)) continue;
    await setMeta(tryHashtagsKey, clock().toISOString());
    try {
      const { inserted } = await run(project);
      console.log(`[hashtags] "${project.name}": ${inserted} new posts`);
      checked.push(project.name);
    } catch (error) {
      console.error(`[hashtags] check failed for "${project.name}":`, error instanceof Error ? error.message : 'unknown error');
    }
  }
  return checked;
}

const reportsDoneKey = 'scheduled_reports_done';
const reportsTryKey = 'scheduled_reports_try';

/** Create the scheduled reports that are due. They come after the brands, so they read the day's coverage. */
export async function createDueReports(run: () => Promise<{ generated: number; failed: number }> = runDueEditions, clock = () => new Date()) {
  const [done, tried] = await Promise.all([getMeta<string>(reportsDoneKey), getMeta<string>(reportsTryKey)]);
  if (!refreshDue(clock(), done, tried)) return null;
  await setMeta(reportsTryKey, clock().toISOString());
  const { generated, failed } = await run();
  if (generated || failed) console.log(`[daily] scheduled reports: ${generated} created, ${failed} failed`);
  // A failed report is tried again two hours later. The ones already created are not repeated.
  if (!failed) await setMeta(reportsDoneKey, clock().toISOString());
  return { generated, failed };
}

async function check() {
  if (running.agilitasDailyBusy) return;
  running.agilitasDailyBusy = true;
  try {
    await refreshDueBrands();
    await checkHashtags();
    await createDueReports();
  } catch (error) {
    console.error('[daily] could not finish the daily jobs:', error instanceof Error ? error.message : 'unknown error');
  } finally {
    running.agilitasDailyBusy = false;
  }
}

/** Listening and PR otherwise change only when someone selects Refresh now. Checking often catches up after the computer was asleep. */
export function scheduleDailyRefresh() {
  if (running.agilitasDailyTimer) return;
  running.agilitasDailyTimer = setInterval(check, checkEvery);
  running.agilitasDailyTimer.unref();
  setTimeout(check, 2 * 60_000).unref();
}
