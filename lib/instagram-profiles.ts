import { and, desc, eq, gte, isNull, lt, or, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { instagramAudienceItems, instagramProfiles } from '@/lib/db/schema';
import { instagramGraph } from '@/lib/owned-instagram';

type Discovery = { business_discovery?: { followers_count?: number; follows_count?: number; media_count?: number } };
const day = 86_400_000;
const refreshDays = 7;
const historyDays = 90;
const keepDays = 120;
/** Meta's answer for personal, private, renamed and deleted accounts. */
const notShared = (issue?: string) => Boolean(issue?.endsWith('code 110'));

/**
 * Followers, following and number of posts of the people who tagged a handle. Meta shares them only for public
 * business and creator accounts. Each person is read once a week, new ones first. Meta allows the whole app
 * about 200 of these requests an hour, apart from the limits of stories and ads, so a reading takes only a part.
 */
export async function collectTaggerProfiles(project: { id: number }, accountId: string, token: string, { now = new Date(), limit = 40 }: { now?: Date; limit?: number } = {}) {
  const db = await getDb();
  const name = sql<string>`lower(${instagramAudienceItems.author})`;
  const due = await db.select({ name }).from(instagramAudienceItems)
    .leftJoin(instagramProfiles, eq(instagramProfiles.username, name))
    .where(and(eq(instagramAudienceItems.projectId, project.id), eq(instagramAudienceItems.accountId, accountId), eq(instagramAudienceItems.source, 'tag'),
      gte(instagramAudienceItems.publishedAt, new Date(now.getTime() - historyDays * day)),
      // The name becomes part of the request, so only valid usernames are asked for.
      sql`${instagramAudienceItems.author} ~ '^[A-Za-z0-9_.]{1,30}$'`,
      or(isNull(instagramProfiles.checkedAt), lt(instagramProfiles.checkedAt, new Date(now.getTime() - refreshDays * day)))))
    .groupBy(name, instagramProfiles.checkedAt)
    .orderBy(sql`${instagramProfiles.checkedAt} asc nulls first`, desc(sql`max(${instagramAudienceItems.publishedAt})`)).limit(limit);
  const result = { read: 0, notShared: 0, issue: undefined as string | undefined };
  let failures = 0;
  for (const { name: username } of due) {
    const { data, issue } = await instagramGraph<Discovery>(token, accountId, { fields: `business_discovery.username(${username}){followers_count,follows_count,media_count}` }, fetch, 15_000);
    const profile = data?.business_discovery;
    if (!profile && !notShared(issue)) {
      result.issue = issue ?? 'Meta returned an unexpected response.';
      // One bad answer is skipped. A limit, or several in a row, ends the reading.
      if (/code (?:4|17|32|613|80\d{3})$/.test(result.issue) || ++failures === 3) break;
      continue;
    }
    failures = 0;
    result[profile ? 'read' : 'notShared']++;
    const values = { followers: profile?.followers_count ?? null, following: profile?.follows_count ?? null, posts: profile?.media_count ?? null, checkedAt: now };
    await db.insert(instagramProfiles).values({ username, ...values }).onConflictDoUpdate({ target: instagramProfiles.username, set: values });
  }
  // People who no longer have a recent tagged post are not read again, and their figures are removed.
  await db.delete(instagramProfiles).where(lt(instagramProfiles.checkedAt, new Date(now.getTime() - keepDays * day)));
  return result;
}
