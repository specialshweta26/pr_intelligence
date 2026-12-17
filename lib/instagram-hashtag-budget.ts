import { sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { meta } from '@/lib/db/schema';
import { INSTAGRAM_HASHTAG_LIMIT } from '@/lib/instagram-watchlist';

// A single upsert locks the account's ledger row across concurrent project refreshes.
export async function reserveInstagramHashtag(accountId: string, tag: string, now = new Date()) {
  const db = await getDb();
  const checkedAt = now.toISOString();
  const cutoff = new Date(now.getTime() - 7 * 86400_000).toISOString();
  const current = sql`(select coalesce(jsonb_object_agg(entry.key, entry.value), '{}'::jsonb)
    from jsonb_each_text(coalesce(${meta.value}, '{}'::jsonb)) as entry
    where entry.value > ${cutoff})`;
  const [reserved] = await db.insert(meta)
    .values({ key: `instagram_hashtag_budget_${accountId}`, value: { [tag]: checkedAt } })
    .onConflictDoUpdate({
      target: meta.key,
      set: { value: sql`${current} || jsonb_build_object(${tag}::text, coalesce(${current} ->> ${tag}::text, ${checkedAt}::text))` },
      setWhere: sql`${current} ? ${tag}
        or (select count(*) from jsonb_object_keys(${current})) < ${INSTAGRAM_HASHTAG_LIMIT}`,
    })
    .returning({ key: meta.key });
  return Boolean(reserved);
}
