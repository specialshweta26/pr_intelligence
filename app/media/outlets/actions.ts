'use server';

import { inArray, sql } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { getCurrentUser, isAdmin } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { outlets } from '@/lib/db/schema';
import { outletEntry } from '@/lib/outlets';
import { fold } from '@/lib/query-plan';
import { isDemoMode } from '@/lib/session';

/** Save the rows the admin changed. Ratings apply to every brand, and a fully cleared row is removed. */
export async function saveOutlets(rows: unknown): Promise<{ ok: boolean; msg: string }> {
  const user = await getCurrentUser();
  if (!user || !isAdmin(user) || isDemoMode()) return { ok: false, msg: 'Only an admin can rate outlets.' };
  if (!Array.isArray(rows) || rows.length > 1000) return { ok: false, msg: 'Could not read the form. Reload the page and try again.' };
  const text = (row: unknown, field: string) => {
    const value = row && typeof row === 'object' ? (row as Record<string, unknown>)[field] : undefined;
    return typeof value === 'string' ? value : '';
  };
  const changed = new Map<string, Exclude<ReturnType<typeof outletEntry>, { error: string }>>();
  for (const row of rows) {
    const entry = outletEntry({ name: text(row, 'name'), tier: text(row, 'tier'), category: text(row, 'category'),
      audience: text(row, 'audience'), audienceSource: text(row, 'audienceSource'), pagesPerVisit: text(row, 'pagesPerVisit'), indiaShare: text(row, 'indiaShare'),
      bounceRate: text(row, 'bounceRate'), visitDuration: text(row, 'visitDuration'), uniqueVisitors: text(row, 'uniqueVisitors'), domain: text(row, 'domain') });
    if ('error' in entry) return { ok: false, msg: entry.error };
    changed.set(fold(entry.name), entry);
  }
  if (!changed.size) return { ok: true, msg: 'Nothing changed.' };
  const isEmpty = (entry: Exclude<ReturnType<typeof outletEntry>, { error: string }>) => entry.tier === null && entry.category === null && entry.audience === null
    && entry.pagesPerVisit === null && entry.indiaShare === null && entry.bounceRate === null && entry.visitDuration === null && entry.uniqueVisitors === null && entry.domain === null;
  const cleared = [...changed].filter(([, entry]) => isEmpty(entry)).map(([key]) => key);
  const values = [...changed].filter(([, entry]) => !isEmpty(entry))
    .map(([key, entry]) => ({ key, ...entry, updatedBy: user.id, updatedAt: new Date() }));
  const db = await getDb();
  // One website belongs to one outlet.
  const domains = values.flatMap(({ key, domain }) => domain ? [{ key, domain }] : []);
  const repeated = domains.find(({ domain }, index) => domains.findIndex((other) => other.domain === domain) !== index);
  if (repeated) return { ok: false, msg: `${repeated.domain} is entered for two outlets. Keep it on one.` };
  if (domains.length) {
    const taken = await db.select({ key: outlets.key, name: outlets.name, domain: outlets.domain }).from(outlets).where(inArray(outlets.domain, domains.map(({ domain }) => domain)));
    const clash = taken.find((row) => !domains.some(({ key, domain }) => key === row.key && domain === row.domain) && !changed.has(row.key));
    if (clash) return { ok: false, msg: `${clash.domain} already belongs to ${clash.name}.` };
  }
  if (cleared.length) await db.delete(outlets).where(inArray(outlets.key, cleared));
  if (values.length) await db.insert(outlets).values(values).onConflictDoUpdate({ target: outlets.key, set: {
    tier: sql`excluded.tier`, category: sql`excluded.category`, audience: sql`excluded.audience`,
    audienceSource: sql`excluded.audience_source`, pagesPerVisit: sql`excluded.pages_per_visit`, indiaShare: sql`excluded.india_share`,
    bounceRate: sql`excluded.bounce_rate`, visitDuration: sql`excluded.visit_duration`, uniqueVisitors: sql`excluded.unique_visitors`, domain: sql`excluded.domain`, updatedBy: sql`excluded.updated_by`, updatedAt: sql`excluded.updated_at`,
  } });
  revalidatePath('/media/outlets');
  revalidatePath('/media/intelligence');
  revalidatePath('/emv');
  return { ok: true, msg: `Saved ${changed.size} ${changed.size === 1 ? 'outlet' : 'outlets'}.` };
}
