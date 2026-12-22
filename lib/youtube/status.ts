import { and, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { getDb, getMeta } from '@/lib/db';
import { youtubeBrandSettings, youtubeCollectionWindows as w } from '@/lib/db/schema';
import type { SourceStatus } from '@/lib/ingest';
import { youtubeSettings } from '@/lib/youtube/settings';

/**
 * How each source's last collection went, for one brand or for all. YouTube has its own engine, which replaced the general
 * search, so its answer comes from the engine's searches: the old search's last result would otherwise stay on screen for good.
 */
export async function sourceStatuses(projectId?: number): Promise<SourceStatus | null> {
  const [stored, settings] = await Promise.all([getMeta<SourceStatus>('source_status'), youtubeSettings()]);
  if (!settings.enabled) return stored;
  const db = await getDb();
  const brands = (await db.select({ id: youtubeBrandSettings.projectId }).from(youtubeBrandSettings)
    .where(and(eq(youtubeBrandSettings.active, true), projectId === undefined ? undefined : eq(youtubeBrandSettings.projectId, projectId)))).map(({ id }) => id);
  if (!brands.length) return stored;
  // One channel that was deleted is not a broken source, so only searches count. Waiting for tomorrow's quota is not a failure either.
  const attempts = (states: string[]) => db.select().from(w).where(and(inArray(w.projectId, brands), isNull(w.channelId), isNotNull(w.startedAt), inArray(w.status, states)))
    .orderBy(desc(w.startedAt), desc(w.id)).limit(1).then(([row]) => row);
  const worked = ['done', 'split', 'partial'];
  const [last, lastOk] = await Promise.all([attempts([...worked, 'failed']), attempts(worked)]);
  const others = { ...stored };
  delete others.youtube;
  if (!last) return others;
  const [run] = lastOk ? await db.select({ found: sql<number>`coalesce(sum(${w.newToBrand}), 0)::int` }).from(w).where(eq(w.jobId, lastOk.jobId)) : [];
  const at = (row: typeof last) => (row.finishedAt ?? row.startedAt)!.toISOString();
  return { ...others, youtube: { ok: last.status !== 'failed', count: run?.found ?? 0, error: last.status === 'failed' ? last.error ?? undefined : undefined,
    // A failed search is stored without an end, or with the end of an earlier try.
    at: last.status === 'failed' ? last.startedAt!.toISOString() : at(last), lastOkAt: lastOk && at(lastOk) } };
}
