import { and, asc, eq, inArray, lte, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { metricHistory } from '@/lib/db/schema';

const istDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata' });
export const historyDay = (at: Date) => istDay.format(at);

type Entity = 'account' | 'account_post' | 'mention';
type Observation = { entity: Entity; key: string; metrics: Record<string, number | null | undefined> };

/**
 * Keep one reading per metric and IST day. A later refresh on the same day replaces the reading,
 * an older one never does. Metrics the provider did not return are skipped, not stored as zero.
 */
export async function recordMetrics(projectId: number, source: string, observations: Observation[], at: Date) {
  const day = historyDay(at);
  const rows = new Map(observations.flatMap(({ entity, key, metrics }) => Object.entries(metrics).flatMap(([metric, value]) =>
    typeof value === 'number' && Number.isFinite(value)
      ? [[`${entity}:${key}:${metric}`, { projectId, entity, entityKey: key, metric, day, value, source, recordedAt: at }] as const] : [])));
  if (!rows.size) return 0;
  const db = await getDb();
  const values = [...rows.values()];
  for (let i = 0; i < values.length; i += 300) {
    await db.insert(metricHistory).values(values.slice(i, i + 300)).onConflictDoUpdate({
      target: [metricHistory.projectId, metricHistory.entity, metricHistory.entityKey, metricHistory.metric, metricHistory.day],
      set: { value: sql`excluded.value`, source: sql`excluded.source`, recordedAt: sql`excluded.recorded_at` },
      setWhere: sql`${metricHistory.recordedAt} <= excluded.recorded_at`,
    });
  }
  return values.length;
}

/**
 * Save the counters of recent public posts. A post is written only when a counter changed since its
 * last reading, because Agilitas Brand Intelligence cannot tell an unchanged count from a post that was not fetched again.
 */
export async function recordMentionMetrics(projectId: number, at = new Date()) {
  const db = await getDb();
  await db.execute(sql`
    insert into metric_history (project_id, entity, entity_key, metric, day, value, source, recorded_at)
    select m.project_id, 'mention', m.id::text, k.metric, ${historyDay(at)}::date, (m.engagement->>k.metric)::float8, m.source, ${at.toISOString()}::timestamptz
    from mentions m cross join (values ('likes'), ('comments'), ('shares'), ('views')) as k(metric)
    left join lateral (
      select h.value from metric_history h where h.project_id = m.project_id and h.entity = 'mention'
        and h.entity_key = m.id::text and h.metric = k.metric order by h.day desc limit 1
    ) as latest on true
    where m.project_id = ${projectId} and m.kind = 'post' and m.import_file_id is null
      and m.published_at >= ${new Date(at.getTime() - 14 * 86_400_000).toISOString()}::timestamptz
      and jsonb_typeof(m.engagement->k.metric) = 'number'
      and latest.value is distinct from (m.engagement->>k.metric)::float8
    on conflict (project_id, entity, entity_key, metric, day)
      do update set value = excluded.value, recorded_at = excluded.recorded_at`);
  // Public posts leave Agilitas Brand Intelligence after 90 days, so their readings go with them.
  await db.execute(sql`delete from metric_history h where h.project_id = ${projectId} and h.entity = 'mention'
    and not exists (select 1 from mentions m where m.id::text = h.entity_key and m.project_id = h.project_id)`);
}

export type Reading = { day: string; value: number };
export type Change = { delta: number; from: string; to: string };

/** Change across a period, from the last reading before it (or the first one inside it) to the last one in it. */
export function periodChange(readings: Reading[], start: string, end: string): Change | null {
  const known = readings.filter(({ day }) => day <= end).sort((a, b) => a.day.localeCompare(b.day));
  const last = known.at(-1);
  const first = known.filter(({ day }) => day < start).at(-1) ?? known[0];
  if (!first || !last || last.day < start || first.day === last.day) return null;
  return { delta: last.value - first.value, from: first.day, to: last.day };
}

/** Follower readings per account key, such as `instagram:1784…`, oldest first. */
export async function followerHistory(projectId: number, keys: string[], end: string) {
  const result = new Map<string, Reading[]>();
  if (!keys.length) return result;
  const db = await getDb();
  const rows = await db.select({ key: metricHistory.entityKey, day: metricHistory.day, value: metricHistory.value }).from(metricHistory)
    .where(and(eq(metricHistory.projectId, projectId), eq(metricHistory.entity, 'account'), eq(metricHistory.metric, 'followers'),
      inArray(metricHistory.entityKey, keys), lte(metricHistory.day, end))).orderBy(asc(metricHistory.day));
  for (const { key, day, value } of rows) result.set(key, [...result.get(key) ?? [], { day: String(day), value }]);
  return result;
}
