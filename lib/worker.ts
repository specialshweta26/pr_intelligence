import type { Job } from 'pg-boss';
import { eq } from 'drizzle-orm';
import { getDb, setMeta } from '@/lib/db';
import { projects } from '@/lib/db/schema';
import { checkHashtags, createDueReports, refreshDueBrands } from '@/lib/daily-refresh';
import { ingestProject } from '@/lib/ingest';
import {
  analyseProject, analysisStatusKey, collectProject, fullRefreshKey, hydrateConnectorCredentials, pruneOldMentions, withBrandLock,
} from '@/lib/pipeline';
import { youtubeTick } from '@/lib/youtube/jobs';
import { searchTick } from '@/lib/search-console/collect';
import { QUEUES, beat, closeStaleRuns, getBoss, markRun, openRuns, queueHashtags, queueRefresh, type BrandJob } from '@/lib/queue';

// The worker: takes refresh jobs off the queue and runs them, one brand at a time, so the free news sources
// are not asked by two brands at once. It runs inside the web app on a single computer, or alone in its
// own container (npm run worker) when the web app is started with WORKER=external.

/** The reason, with the database's own when a query failed (drizzle puts it in `cause`; its message only repeats the query). */
const message = (error: unknown) => {
  if (!(error instanceof Error)) return String(error).slice(0, 300);
  const cause = error.cause instanceof Error ? error.cause.message : null;
  const text = cause && error.message.startsWith('Failed query') ? `Database: ${cause}` : error.message;
  return text.slice(0, 300);
};

async function brand(projectId: number) {
  const [project] = await (await getDb()).select().from(projects).where(eq(projects.id, projectId));
  return project ?? null;
}

async function collect([job]: Job<BrandJob>[]) {
  if (job.data.kind === 'hashtags') return hashtags(job);
  const { projectId, runId, digest } = job.data;
  const project = await brand(projectId);
  if (!project) return markRun(runId, { status: 'failed', finishedAt: new Date(), error: 'The brand no longer exists.' });
  await markRun(runId, { status: 'collecting', startedAt: new Date(), error: null });
  try {
    await hydrateConnectorCredentials();
    const { inserted } = await withBrandLock(projectId, () => collectProject(project));
    await markRun(runId, { status: 'analysing', collectedAt: new Date(), inserted });
    // Collection counts as the day's refresh: a failing AI provider must not make it collect again in two hours.
    await setMeta(fullRefreshKey(projectId), new Date().toISOString());
    const analysis = await (await getBoss()).send(QUEUES.analyse, { projectId, runId, digest } satisfies BrandJob, { singletonKey: `p${projectId}` });
    // An analysis of this brand is already waiting: it takes every mention not yet analysed, these included.
    if (!analysis) await markRun(runId, { status: 'done', finishedAt: new Date(), error: 'Analysis left to the one already waiting for this brand.' });
  } catch (error) {
    await markRun(runId, { status: 'failed', finishedAt: new Date(), error: message(error) });
    throw error;
  }
}

async function analyse([job]: Job<BrandJob>[]) {
  const { projectId, runId, digest } = job.data;
  const project = await brand(projectId);
  if (!project) return;
  try {
    // No collection lock: the queue already runs one analysis per brand, and collecting may go on meanwhile.
    const row = await analyseProject(project, { full: true, digest }, 0);
    await setMeta(analysisStatusKey(projectId), { ok: true, at: new Date().toISOString() });
    await markRun(runId, { status: 'done', finishedAt: new Date(), analysed: Number(row.analyzed ?? 0) });
  } catch (error) {
    await setMeta(analysisStatusKey(projectId), { ok: false, at: new Date().toISOString(), error: message(error) });
    // What was collected stays. The queue tries the analysis again later; the articles left are analysed then or on the next refresh.
    await markRun(runId, { status: 'partial', finishedAt: new Date(), error: `Analysis failed: ${message(error)}` });
    throw error;
  }
}

async function hashtags(job: Job<BrandJob>) {
  const { projectId, runId } = job.data;
  const project = await brand(projectId);
  if (!project) return;
  await markRun(runId, { status: 'collecting', startedAt: new Date() });
  try {
    await hydrateConnectorCredentials();
    const { inserted } = await withBrandLock(projectId, () => ingestProject(project, { hashtagsOnly: true }));
    await markRun(runId, { status: 'done', finishedAt: new Date(), inserted });
  } catch (error) {
    await markRun(runId, { status: 'failed', finishedAt: new Date(), error: message(error) });
  }
}

/** Every 15 minutes: queue the brands due for their daily refresh and hashtag check, then the reports once the brands are done. */
async function scheduledCheck() {
  await beat();
  await closeStaleRuns();
  await refreshDueBrands(async (projectId) => { await queueRefresh(projectId, 'daily', { digest: true }); return { skipped: false }; });
  await checkHashtags(async (project) => { await queueHashtags(project.id); return { inserted: 0 }; });
  // Reports read the day's coverage, so they wait until no brand is still being refreshed.
  if ((await openRuns()).length === 0) {
    await createDueReports();
    await pruneOldMentions();
  }
}

const holder = globalThis as typeof globalThis & { agilitasWorker?: Promise<void> };

export function startWorker() {
  holder.agilitasWorker ??= (async () => {
    const boss = await getBoss();
    await boss.work<BrandJob>(QUEUES.collect, { localConcurrency: 1 }, collect);
    await boss.work<BrandJob>(QUEUES.analyse, { localConcurrency: 1 }, analyse);
    await boss.work(QUEUES.check, { localConcurrency: 1 }, scheduledCheck);
    await boss.schedule(QUEUES.check, '*/15 * * * *', null, { tz: 'Asia/Kolkata' });
    await boss.work(QUEUES.youtube, { localConcurrency: 1 }, async () => { await hydrateConnectorCredentials(); await youtubeTick(); });
    await boss.schedule(QUEUES.youtube, '*/5 * * * *', null, { tz: 'Asia/Kolkata' });
    await boss.work(QUEUES.search, { localConcurrency: 1 }, async () => { await searchTick(); });
    await boss.schedule(QUEUES.search, '*/15 * * * *', null, { tz: 'Asia/Kolkata' });
    // A first check soon after starting catches up after the computer was asleep.
    await boss.send(QUEUES.check, null, { startAfter: 60 });
    await beat();
    console.log('[worker] taking refresh jobs');
  })().catch((error) => { holder.agilitasWorker = undefined; throw error; });
  return holder.agilitasWorker;
}

export async function stopWorker() {
  if (!holder.agilitasWorker) return;
  await (await getBoss()).stop({ graceful: true, timeout: 60_000 });
  holder.agilitasWorker = undefined;
}
