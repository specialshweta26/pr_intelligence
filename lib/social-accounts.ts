import { and, asc, eq, lte, or, sql } from 'drizzle-orm';
import { decryptConnectorSecret, encryptConnectorSecret, getStoredKey } from '@/lib/connector-credentials';
import { getDb, getMeta, setMeta } from '@/lib/db';
import { socialAccounts } from '@/lib/db/schema';
import { historyDay, recordMetrics } from '@/lib/metric-history';
import { getOwnedInstagramAccounts, getOwnedInstagramSnapshot, ownedInstagramToken, OwnedInstagramError, refreshOwnedInstagram } from '@/lib/owned-instagram';
import { accountIdentifier, measuredCount, readSocialAccount, SocialAccountError, type AccountPost, type SocialPlatform } from '@/lib/social-account-platforms';

type Project = { id: number; name: string };
type RegisteredPlatform = Exclude<SocialPlatform, 'instagram'>;

const tokenKeys = { facebook: 'META_ACCESS_TOKEN', linkedin: 'LINKEDIN_ACCESS_TOKEN', x: 'X_BEARER_TOKEN' } as const;
const instagramStatusKey = (projectId: number, accountId: string) => `social-accounts:instagram:${projectId}:${accountId}`;

export async function saveSocialAccount(projectId: number, platform: RegisteredPlatform, identifier: string, label: string, token: string, shared: boolean) {
  const normalized = accountIdentifier(platform, identifier);
  if (!normalized) throw new SocialAccountError('Enter a valid account identifier for this platform.');
  const credential = token ? encryptConnectorSecret(token) : undefined;
  const access = credential ? { credential, sharedCredential: false } : shared ? { credential: null, sharedCredential: true } : {};
  const db = await getDb();
  await db.insert(socialAccounts).values({ projectId, platform, identifier: normalized, label: label || null, ...access })
    .onConflictDoUpdate({
      target: [socialAccounts.projectId, socialAccounts.platform, socialAccounts.identifier],
      set: { label: label || sql`${socialAccounts.label}`, ...access },
    });
  return `${platform}:${normalized}`;
}

async function accountToken(row: Pick<typeof socialAccounts.$inferSelect, 'platform' | 'credential' | 'sharedCredential'>) {
  if (row.credential) {
    try { return decryptConnectorSecret(row.credential); } catch { return undefined; }
  }
  if (!row.sharedCredential) return undefined;
  const key = tokenKeys[row.platform];
  return await getStoredKey(key) ?? process.env[key]?.trim();
}

export async function syncSocialAccount(project: Project, platform: RegisteredPlatform, identifier: string) {
  const db = await getDb();
  const target = and(eq(socialAccounts.projectId, project.id), eq(socialAccounts.platform, platform), eq(socialAccounts.identifier, identifier));
  const [row] = await db.select().from(socialAccounts).where(target);
  if (!row) throw new SocialAccountError('Account not found for this brand.');
  const startedAt = new Date();
  const updateCurrent = and(target, or(sql`${socialAccounts.checkedAt} is null`, lte(socialAccounts.checkedAt, startedAt)),
    sql`${socialAccounts.credential} is not distinct from ${row.credential}`, eq(socialAccounts.sharedCredential, row.sharedCredential));
  try {
    const token = await accountToken(row);
    if (!token) throw new SocialAccountError('Add a token for this account before refreshing.');
    const snapshot = await readSocialAccount(platform, identifier, token, row.providerId);
    const posts = Object.fromEntries(snapshot.posts.map((post) => [post.id, post]));
    await db.update(socialAccounts).set({
      checkedAt: startedAt, refreshedAt: startedAt, followers: snapshot.followers ?? null,
      label: row.label ?? snapshot.label, providerId: snapshot.providerId, issue: snapshot.issue ?? null,
      posts: sql`${socialAccounts.posts} || ${JSON.stringify(posts)}::jsonb`,
    }).where(updateCurrent);
    await recordAccountMetrics(project.id, platform, identifier, snapshot.followers, snapshot.posts, startedAt);
  } catch (error) {
    const issue = error instanceof SocialAccountError ? error.message : 'Could not refresh account data. Try again.';
    await db.update(socialAccounts).set({ checkedAt: startedAt, issue }).where(updateCurrent);
    throw new SocialAccountError(issue);
  }
}

export async function syncInstagramAccount(project: Project, accountId: string) {
  const accounts = await getOwnedInstagramAccounts(project);
  if (!accounts.some((account) => account.accountId === accountId)) throw new SocialAccountError('Account not found for this brand.');
  const key = instagramStatusKey(project.id, accountId);
  try {
    const snapshot = await refreshOwnedInstagram(project, accountId);
    await recordInstagramSnapshot(project.id, accountId, snapshot);
    await setMeta(key, null);
  } catch (error) {
    const issue = error instanceof OwnedInstagramError
      ? error.message : 'Could not refresh Instagram. Check this account’s Meta token and permissions.';
    await setMeta(key, issue);
    throw new SocialAccountError(issue);
  }
}

function recordAccountMetrics(projectId: number, platform: SocialPlatform, identifier: string, followers: number | null | undefined,
  posts: { id: string; likes?: number | null; comments?: number | null; shares?: number | null; views?: number | null; reach?: number | null }[], at: Date) {
  return recordMetrics(projectId, platform, [
    { entity: 'account', key: `${platform}:${identifier}`, metrics: { followers } },
    ...posts.map(({ id, likes, comments, shares, views, reach }) => ({
      entity: 'account_post' as const, key: `${platform}:${id}`, metrics: { likes, comments, shares, views, reach } })),
  ], at);
}

const recordInstagramSnapshot = (projectId: number, accountId: string, snapshot: NonNullable<Awaited<ReturnType<typeof getOwnedInstagramSnapshot>>>) =>
  recordAccountMetrics(projectId, 'instagram', accountId, snapshot.followers, snapshot.posts, new Date(snapshot.checkedAt));

/**
 * Refresh each connected handle once per IST day, so its history has no gaps. The reading already
 * stored is saved first, which gives existing accounts a starting point. X bills every read, so X
 * accounts are only recorded when someone refreshes them.
 */
export async function syncAccountsDaily(project: Project, now = new Date()) {
  const today = historyDay(now);
  const db = await getDb();
  const [registered, instagram] = await Promise.all([
    db.select().from(socialAccounts).where(eq(socialAccounts.projectId, project.id)), getOwnedInstagramAccounts(project),
  ]);
  const result = { refreshed: 0, failed: 0 };
  const attempt = async (task: () => Promise<unknown>) => {
    try { await task(); result.refreshed++; } catch (error) {
      result.failed++;
      console.error(`[accounts] daily refresh failed for "${project.name}":`, error instanceof Error ? error.message : 'unknown error');
    }
  };
  for (const { accountId } of instagram) {
    const snapshot = await getOwnedInstagramSnapshot(project.id, accountId);
    if (snapshot) await recordInstagramSnapshot(project.id, accountId, snapshot);
    const due = !snapshot || historyDay(new Date(snapshot.checkedAt)) < today;
    if (due && await ownedInstagramToken(project.id, accountId)) await attempt(() => syncInstagramAccount(project, accountId));
  }
  for (const row of registered) {
    if (row.refreshedAt) await recordAccountMetrics(project.id, row.platform, row.identifier, row.followers, Object.values(row.posts), row.refreshedAt);
    const due = !row.checkedAt || historyDay(row.checkedAt) < today;
    if (row.platform !== 'x' && due && await accountToken(row)) await attempt(() => syncSocialAccount(project, row.platform, row.identifier));
  }
  return result;
}

export const accountMetrics = ['likes', 'comments', 'shares', 'views', 'reach'] as const;

export function summarizeAccountPosts(posts: AccountPost[]) {
  const counters = Object.fromEntries(accountMetrics.map((metric) => [metric, posts.reduce<number | null>((sum, post) =>
    post[metric] === undefined ? sum : (sum ?? 0) + post[metric], null)])) as Record<typeof accountMetrics[number], number | null>;
  return { posts: posts.length, measured: posts.filter((post) =>
    post.likes !== undefined || post.comments !== undefined || post.shares !== undefined).length, ...counters };
}

export async function socialAccountDashboard(project: Project, range: { from: string; to: string; source?: string }) {
  const db = await getDb();
  const [registered, instagram] = await Promise.all([
    db.select().from(socialAccounts).where(eq(socialAccounts.projectId, project.id)).orderBy(asc(socialAccounts.id)),
    getOwnedInstagramAccounts(project),
  ]);
  const instagramRows = await Promise.all(instagram.map(async ({ accountId, username }) => {
    const [snapshot, token, lastIssue] = await Promise.all([
      getOwnedInstagramSnapshot(project.id, accountId), ownedInstagramToken(project.id, accountId),
      getMeta<string>(instagramStatusKey(project.id, accountId)),
    ]);
    const posts = (snapshot?.posts ?? []).flatMap((post): AccountPost[] => {
      if (!post.date) return [];
      return [{ id: post.id, date: post.date, title: post.title, url: post.url ?? undefined,
        likes: measuredCount(post.likes), comments: measuredCount(post.comments), shares: measuredCount(post.shares),
        views: measuredCount(post.views), reach: measuredCount(post.reach) }];
    });
    return {
      platform: 'instagram' as const, identifier: accountId, label: snapshot?.username || username ? `@${snapshot?.username ?? username}` : accountId,
      credentialSet: Boolean(token), refreshedAt: snapshot?.checkedAt ?? null, issue: lastIssue ?? snapshot?.issues[0] ?? null,
      followers: snapshot?.followers ?? null, posts,
    };
  }));
  const all = [...instagramRows, ...registered.map((row) => ({
    platform: row.platform, identifier: row.identifier, label: row.label || (row.platform === 'x' ? `@${row.identifier}` : row.identifier),
    credentialSet: Boolean(row.credential || row.sharedCredential), refreshedAt: row.refreshedAt?.toISOString() ?? null,
    issue: row.issue, followers: row.followers, posts: Object.values(row.posts),
  }))];
  const accounts = all.filter((account) => !range.source || account.platform === range.source).map((account) => {
    const posts = account.posts.filter((post) => post.date >= range.from && post.date < range.to)
      .sort((a, b) => b.date.localeCompare(a.date));
    return { ...account, posts, key: `${account.platform}:${account.identifier}`, totals: summarizeAccountPosts(posts) };
  });
  return { accounts, allCount: all.length };
}
