import { and, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { instagramAudienceItems } from '@/lib/db/schema';
import type { IntelligenceScope } from '@/lib/intelligence-scope';
import { followerHistory, type Reading } from '@/lib/metric-history';
import { socialAccountDashboard } from '@/lib/social-accounts';
import { trendPoints, type TrendPoint } from '@/lib/trend';

type Account = Pick<Awaited<ReturnType<typeof socialAccountDashboard>>['accounts'][number], 'key' | 'platform' | 'identifier' | 'label' | 'posts'>;
type Tone = { account: string; day: string; positive: number; negative: number; classified: number };
const istDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata' });

/** Daily posts, their interactions, follower readings and audience tone, one series per owned handle. */
export function handlePoints(scope: Parameters<typeof trendPoints>[0], accounts: Account[], followers: Map<string, Reading[]>, tones: Tone[],
  href: (key: string) => string, now?: Date): TrendPoint[] {
  const points = trendPoints(scope, accounts.map(({ key }) => ({ key, rows: [], href: () => href(key) })), now);
  for (const point of points) for (const account of accounts) {
    const posts = account.posts.filter(({ date }) => istDay.format(new Date(date)) === point.key);
    const measured = posts.filter(({ likes, comments, shares }) => likes != null || comments != null || shares != null);
    const tone = account.platform === 'instagram' ? tones.find(({ account: id, day }) => id === account.identifier && day === point.key) : undefined;
    point.values[account.key] = {
      items: posts.length, previous: 0,
      interactions: measured.length ? measured.reduce((sum, { likes, comments, shares }) => sum + (likes ?? 0) + (comments ?? 0) + (shares ?? 0), 0) : null,
      net: tone?.classified ? 100 * (tone.positive - tone.negative) / tone.classified : null,
      followers: followers.get(account.key)?.find(({ day }) => day === point.key)?.value ?? null,
    };
  }
  return points;
}

/** `audienceAccounts` are the accounts whose comments the signed-in user may read. */
export async function handleTrend(project: { id: number; name: string }, scope: IntelligenceScope, audienceAccounts: string[], href: (key: string) => string) {
  const { accounts } = await socialAccountDashboard(project, { from: scope.from, to: scope.to });
  // One day has no daily trend to draw.
  if (!accounts.length || scope.start === scope.end) return { accounts, points: [] };
  const db = await getDb();
  const day = sql<string>`to_char(${instagramAudienceItems.publishedAt} at time zone 'Asia/Kolkata', 'YYYY-MM-DD')`;
  const [followers, tones] = await Promise.all([
    followerHistory(project.id, accounts.map(({ key }) => key), scope.end),
    audienceAccounts.length ? db.select({ account: instagramAudienceItems.accountId, day,
      positive: sql<number>`(count(*) filter (where ${instagramAudienceItems.sentiment} = 'positive'))::int`,
      negative: sql<number>`(count(*) filter (where ${instagramAudienceItems.sentiment} = 'negative'))::int`,
      classified: sql<number>`(count(*) filter (where ${instagramAudienceItems.sentiment} in ('positive','negative','neutral','mixed')))::int`,
    }).from(instagramAudienceItems).where(and(eq(instagramAudienceItems.projectId, project.id), inArray(instagramAudienceItems.accountId, audienceAccounts),
      gte(instagramAudienceItems.publishedAt, new Date(scope.from)), lt(instagramAudienceItems.publishedAt, new Date(scope.to))))
      .groupBy(instagramAudienceItems.accountId, sql`2`) : [],
  ]);
  return { accounts, points: handlePoints(scope, accounts, followers, tones, href) };
}
