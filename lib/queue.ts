import { PgBoss } from 'pg-boss';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { getDb, setMeta } from '@/lib/db';
import { projects, refreshRuns } from '@/lib/db/schema';

// Refreshes go through a queue kept in Postgres (pg-boss). The web app only adds jobs; a worker collects, then
// analyses. Each brand has at most one collection queued and one running, so a second click or the daily check
// never starts a refresh on top of another, and a job survives a restart of the app.

export const QUEUES = {
  collect: 'brand-collect',
  analyse: 'brand-analyse',
  check: 'scheduled-check',
  youtube: 'youtube-collect',
  search: 'search-console',
} as const;

export type Trigger = 'manual' | 'daily' | 'hashtags';
export type RunStatus = 'queued' | 'collecting' | 'analysing' | 'done' | 'partial' | 'failed';
/** `hashtags` is the short Instagram hashtag check. It shares the collection queue, so the worker never runs it during a collection. */
export type BrandJob = { projectId: number; runId: number; digest?: boolean; kind?: 'refresh' | 'hashtags' };

/** A queue needs a Postgres server the worker can reach. A serverless host, the demo and the embedded database run refreshes in the request. */
export function queueEnabled() {
  return Boolean(process.env.DATABASE_URL) && !process.env.VERCEL && process.env.DEMO_MODE !== '1' && process.env.QUEUE !== 'off';
}

const holder = globalThis as typeof globalThis & { agilitasBoss?: Promise<PgBoss> };

export function getBoss() {
  holder.agilitasBoss ??= (async () => {
    const boss = new PgBoss({ connectionString: process.env.DATABASE_URL!, schema: 'pgboss', max: 4 });
    boss.on('error', (error: Error) => console.error('[queue]', error.message));
    await boss.start();
    // One queued and one active job per brand (the singleton key): repeated requests join the one already waiting.
    // A job that runs longer than its limit is failed and tried again later.
    await ensureQueue(boss, QUEUES.collect, { policy: 'stately', expireInSeconds: 45 * 60, retryLimit: 1, retryDelay: 15 * 60 });
    await ensureQueue(boss, QUEUES.analyse, { policy: 'stately', expireInSeconds: 45 * 60, retryLimit: 2, retryDelay: 30 * 60, retryBackoff: true });
    await ensureQueue(boss, QUEUES.check, { policy: 'stately', expireInSeconds: 50 * 60, retryLimit: 0 });
    // Its own queue: a long YouTube backfill never delays the brands' other sources.
    await ensureQueue(boss, QUEUES.youtube, { policy: 'stately', expireInSeconds: 20 * 60, retryLimit: 0 });
    await ensureQueue(boss, QUEUES.search, { policy: 'stately', expireInSeconds: 20 * 60, retryLimit: 0 });
    return boss;
  })().catch((error) => { holder.agilitasBoss = undefined; throw error; });
  return holder.agilitasBoss;
}

async function ensureQueue(boss: PgBoss, name: string, options: Parameters<PgBoss['createQueue']>[1]) {
  if (!await boss.getQueue(name)) return boss.createQueue(name, options);
  // The policy is fixed when a queue is made; its limits can change.
  const { policy: _policy, ...limits } = options ?? {};
  void _policy;
  await boss.updateQueue(name, limits);
}

const brandKey = (projectId: number) => `p${projectId}`;

/** Ask for a refresh of a brand. When one is already waiting, that one is returned instead of a second. */
export async function queueRefresh(projectId: number, trigger: Trigger, options: { digest?: boolean } = {}) {
  const db = await getDb();
  const waiting = await db.select({ id: refreshRuns.id }).from(refreshRuns)
    .where(and(eq(refreshRuns.projectId, projectId), eq(refreshRuns.status, 'queued'), sql`${refreshRuns.trigger} <> 'hashtags'`))
    .orderBy(desc(refreshRuns.id)).limit(1);
  if (waiting[0]) return { runId: waiting[0].id, joined: true };
  const [run] = await db.insert(refreshRuns).values({ projectId, trigger }).returning({ id: refreshRuns.id });
  const boss = await getBoss();
  const job = await boss.send(QUEUES.collect, { projectId, runId: run.id, digest: options.digest } satisfies BrandJob, { singletonKey: brandKey(projectId) });
  if (!job) {
    // The queue already holds one for this brand that this table lost track of: it will run in its place.
    await db.update(refreshRuns).set({ status: 'failed', finishedAt: new Date(), error: 'A refresh of this brand was already waiting.' }).where(eq(refreshRuns.id, run.id));
    return { runId: run.id, joined: true };
  }
  return { runId: run.id, joined: false };
}

export async function queueHashtags(projectId: number) {
  const db = await getDb();
  const [run] = await db.insert(refreshRuns).values({ projectId, trigger: 'hashtags' }).returning({ id: refreshRuns.id });
  const job = await (await getBoss()).send(QUEUES.collect, { projectId, runId: run.id, kind: 'hashtags' } satisfies BrandJob, { singletonKey: `h${projectId}` });
  if (!job) await db.delete(refreshRuns).where(eq(refreshRuns.id, run.id));
  return Boolean(job);
}

/** Have the YouTube engine look for work now instead of at its next turn. */
export async function wakeYoutube() {
  if (queueEnabled()) await (await getBoss()).send(QUEUES.youtube, null);
}

/** Read Search Console now instead of at its next turn. */
export async function wakeSearch() {
  if (queueEnabled()) await (await getBoss()).send(QUEUES.search, null);
}

export async function markRun(runId: number, change: Partial<typeof refreshRuns.$inferInsert>) {
  await (await getDb()).update(refreshRuns).set(change).where(eq(refreshRuns.id, runId));
}

export async function readRun(runId: number) {
  const [run] = await (await getDb()).select().from(refreshRuns).where(eq(refreshRuns.id, runId));
  return run ?? null;
}

export async function recentRuns(projectId: number, limit = 25) {
  return (await getDb()).select().from(refreshRuns).where(eq(refreshRuns.projectId, projectId)).orderBy(desc(refreshRuns.id)).limit(limit);
}

/** Refreshes still waiting or running, across brands. */
export async function openRuns() {
  return (await getDb()).select({ id: refreshRuns.id, projectId: refreshRuns.projectId, status: refreshRuns.status, name: projects.name })
    .from(refreshRuns).innerJoin(projects, eq(projects.id, refreshRuns.projectId))
    .where(inArray(refreshRuns.status, ['queued', 'collecting', 'analysing']));
}

/** A run left half-way by a stopped worker is closed, so it does not show as running for ever. */
export async function closeStaleRuns(olderThanHours = 3) {
  await (await getDb()).update(refreshRuns).set({ status: 'failed', finishedAt: new Date(), error: 'Stopped before finishing (the worker was restarted or ran out of time).' })
    .where(and(inArray(refreshRuns.status, ['queued', 'collecting', 'analysing']), sql`${refreshRuns.queuedAt} < now() - make_interval(hours => ${olderThanHours})`));
}

export const workerHeartbeatKey = 'worker_heartbeat';
export const beat = () => setMeta(workerHeartbeatKey, new Date().toISOString());
