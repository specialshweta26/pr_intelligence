import { decryptConnectorSecret, encryptConnectorSecret, getStoredKey } from '@/lib/connector-credentials';
import { and, eq, sql } from 'drizzle-orm';
import { getDb, getMeta, setMeta } from '@/lib/db';
import { instagramOwnedAccounts, meta, projects, users } from '@/lib/db/schema';
import { instagramFormat } from '@/lib/instagram-formats';

const GRAPH = 'https://graph.facebook.com/v21.0/';
const DAY = 86_400_000;
const LOOKBACK = 28;
export const OWNED_INSTAGRAM_MEDIA_LIMIT = 50;
const accountKey = (projectId: number) => `owned-instagram:account:${projectId}`;
const snapshotKey = (projectId: number, accountId: string) => `owned-instagram:snapshot:${projectId}:${accountId}`;
export class OwnedInstagramError extends Error {
  constructor(message: string, readonly code?: 'account_in_use') {
    super(message);
  }
}

type Project = { id: number; name: string };
type Profile = { id?: string; username?: string; followers_count?: number; media_count?: number };
type Edge<T> = { data?: T[]; paging?: { next?: string; cursors?: { after?: string } } };
type Metric = { name: string; values?: { value: number; end_time?: string }[]; total_value?: { value: number } };
type Media = { id: string; timestamp?: string; permalink?: string; caption?: string; media_type?: string; media_product_type?: string; like_count?: number; comments_count?: number };
type Page = { name?: string; instagram_business_account?: { id?: string } };

export type OwnedInstagramSnapshot = {
  checkedAt: string;
  username: string;
  followers: number | null;
  mediaCount: number | null;
  dailyReach: { endDate: string; reach: number }[];
  posts: {
    id: string; date: string | null; url: string | null; title: string; format: string;
    likes: number | null; comments: number | null; reach: number | null; saves: number | null; shares: number | null;
    /** Only present on posts read since these figures were added. */
    interactions?: number | null; reposts?: number | null; follows?: number | null; profileVisits?: number | null; profileActivity?: number | null;
    /** Share of Reel views that left in the first seconds, in percent. */ skipRate?: number | null; hashtags?: string[];
    views?: number | null; averageWatchMs?: number | null; totalWatchMs?: number | null;
  }[];
  page: string | null;
  issues: string[];
};

const safeCount = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
export const validInstagramId = (value: unknown): value is string => typeof value === 'string' && /^\d{5,30}$/.test(value);

export async function instagramCredential(field: 'META_ACCESS_TOKEN' | 'INSTAGRAM_USER_ID') {
  return await getStoredKey(field) ?? process.env[field]?.trim();
}

async function savedInstagramAccount(projectId: number) {
  const db = await getDb();
  // Read older numeric JSON values as text to preserve large Instagram IDs exactly.
  const [row] = await db.select({
    id: sql<string | null>`coalesce(${meta.value}->>'accountId', ${meta.value}#>>'{}')`,
  }).from(meta).where(eq(meta.key, accountKey(projectId)));
  return row?.id;
}

async function defaultInstagramProject() {
  const db = await getDb();
  // Retain the original one8 connection for its admin-owned project. A
  // project created with the same display name cannot inherit that account.
  const [project] = await db.select({ id: projects.id }).from(projects)
    .leftJoin(users, eq(projects.ownerId, users.id))
    .where(sql`${projects.name} = 'one8 PR Intelligence' and (${users.role} = 'admin' or ${projects.ownerId} is null)`)
    .orderBy(projects.id).limit(1);
  return project?.id;
}

export async function getOwnedInstagramAccounts(project: Project) {
  const db = await getDb();
  const [saved, defaultId, rows] = await Promise.all([
    savedInstagramAccount(project.id), instagramCredential('INSTAGRAM_USER_ID'),
    db.select({ accountId: instagramOwnedAccounts.accountId, username: instagramOwnedAccounts.username })
      .from(instagramOwnedAccounts).where(eq(instagramOwnedAccounts.projectId, project.id))
      .orderBy(instagramOwnedAccounts.addedAt, instagramOwnedAccounts.accountId),
  ]);
  const fallbackId = project.name === 'one8 PR Intelligence' && validInstagramId(defaultId)
    && await defaultInstagramProject() === project.id ? defaultId : null;
  const explicit = validInstagramId(saved) ? saved : null;
  const legacyId = explicit ?? fallbackId;
  const registered = rows.map((row) => ({ ...row, fallback: Boolean(!explicit && row.accountId === fallbackId) }));
  if (!legacyId) return registered;
  const existing = registered.find(({ accountId }) => accountId === legacyId);
  const legacyUsername = existing ? null : (await getOwnedInstagramSnapshot(project.id, legacyId))?.username;
  return [
    existing ?? { accountId: legacyId, username: legacyUsername ?? (explicit ? null : 'one8globalstore'), fallback: !explicit },
    ...registered.filter(({ accountId }) => accountId !== legacyId),
  ];
}

/**
 * The account a brand's hashtags are read with, and its token. Meta allows each account 30 different hashtags in seven
 * days, so a brand uses its own connected account, and the shared one only until it has one.
 */
export async function hashtagConnection(projectId: number, shared: { token: string; accountId: string }) {
  const own = await (await getDb()).select({ accountId: instagramOwnedAccounts.accountId }).from(instagramOwnedAccounts)
    .where(eq(instagramOwnedAccounts.projectId, projectId)).orderBy(instagramOwnedAccounts.addedAt, instagramOwnedAccounts.accountId);
  if (!own.length || own.some(({ accountId }) => accountId === shared.accountId)) return shared;
  const [{ accountId }] = own;
  const token = await ownedInstagramToken(projectId, accountId);
  return token ? { token, accountId } : shared;
}

export async function ownedInstagramToken(projectId: number, accountId: string | null) {
  if (!accountId) return undefined;
  const db = await getDb();
  const [row] = await db.select({ credential: instagramOwnedAccounts.credential }).from(instagramOwnedAccounts)
    .where(and(eq(instagramOwnedAccounts.projectId, projectId), eq(instagramOwnedAccounts.accountId, accountId)));
  if (!row?.credential) return instagramCredential('META_ACCESS_TOKEN');
  try { return decryptConnectorSecret(row.credential); } catch { return undefined; }
}

/** The shared token can see the ad accounts of every brand, so only an admin chooses from them. A brand's owner can use the brand's own token. */
export async function canConnectAds(project: Project, accountId: string, admin: boolean) {
  if (!(await getOwnedInstagramAccounts(project)).some((account) => account.accountId === accountId)) return false;
  if (admin) return true;
  const [row] = await (await getDb()).select({ credential: instagramOwnedAccounts.credential }).from(instagramOwnedAccounts)
    .where(and(eq(instagramOwnedAccounts.projectId, project.id), eq(instagramOwnedAccounts.accountId, accountId)));
  return Boolean(row?.credential);
}

export async function ownedInstagramConnection(project: Project, requestedAccount?: string) {
  const accounts = await getOwnedInstagramAccounts(project);
  const selected = requestedAccount ? accounts.find(({ accountId }) => accountId === requestedAccount) : accounts[0];
  return {
    accountId: selected?.accountId ?? null,
    fallback: Boolean(selected?.fallback),
    hasToken: Boolean(selected ? await ownedInstagramToken(project.id, selected.accountId) : await instagramCredential('META_ACCESS_TOKEN')),
    accounts,
  };
}

export async function registerOwnedInstagramAccount(project: Project, accountId: string, accountToken?: string) {
  const [token, defaultId] = await Promise.all([
    accountToken ?? ownedInstagramToken(project.id, accountId), instagramCredential('INSTAGRAM_USER_ID'),
  ]);
  if (!token || !validInstagramId(accountId)) throw new OwnedInstagramError('A valid account ID and Meta token are required.');
  const fallbackOwner = accountId === defaultId ? await defaultInstagramProject() : undefined;
  const db = await getDb();
  const [[legacy], [assigned]] = await Promise.all([
    db.select({ key: meta.key }).from(meta).where(sql`
      starts_with(${meta.key}, 'owned-instagram:account:')
      and ${meta.key} <> ${accountKey(project.id)}
      and coalesce(${meta.value}->>'accountId', ${meta.value}#>>'{}') = ${accountId}
    `).limit(1),
    db.select({ projectId: instagramOwnedAccounts.projectId }).from(instagramOwnedAccounts)
      .where(eq(instagramOwnedAccounts.accountId, accountId)).limit(1),
  ]);
  if (legacy || assigned && assigned.projectId !== project.id || fallbackOwner !== undefined && fallbackOwner !== project.id) {
    throw new OwnedInstagramError('This Instagram account already belongs to another brand.', 'account_in_use');
  }
  const profile = await instagramGraph<Profile>(token, accountId, { fields: 'id,username' });
  if (profile.data?.id !== accountId || !profile.data.username) throw new OwnedInstagramError('Meta did not grant access to this account.');
  const credential = accountToken ? encryptConnectorSecret(accountToken) : undefined;
  const [registered] = await db.insert(instagramOwnedAccounts).values({ projectId: project.id, accountId, username: profile.data.username, credential })
    .onConflictDoUpdate({
      target: instagramOwnedAccounts.accountId,
      set: { username: profile.data.username, credential },
      setWhere: eq(instagramOwnedAccounts.projectId, project.id),
    }).returning({ accountId: instagramOwnedAccounts.accountId });
  if (!registered) throw new OwnedInstagramError('This Instagram account already belongs to another brand.', 'account_in_use');
}

export async function saveOwnedInstagramAccount(projectId: number, accountId: string) {
  if (!validInstagramId(accountId)) throw new OwnedInstagramError('Enter a numeric Instagram professional account ID.');
  await setMeta(accountKey(projectId), { accountId });
}

export async function getOwnedInstagramSnapshot(projectId: number, accountId: string | null) {
  return accountId ? getMeta<OwnedInstagramSnapshot>(snapshotKey(projectId, accountId)) : null;
}

export async function instagramGraph<T>(token: string, path: string, params: Record<string, string | number>, fetcher: typeof fetch = fetch, timeoutMs = 4500) {
  const url = new URL(path, GRAPH);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
  try {
    const response = await fetcher(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
    });
    const body = await response.json() as T & { error?: { code?: number; message?: string } };
    if (!response.ok || body.error) return {
      issue: `Meta HTTP ${response.status}${body.error?.code ? ` / code ${body.error.code}` : ''}`,
      needsMetricType: /metric_type/i.test(body.error?.message ?? ''),
      unsupportedMetric: response.status === 400 && /metric/i.test(body.error?.message ?? ''),
    };
    return { data: body };
  } catch {
    return { issue: 'Meta did not respond with usable data.' };
  }
}

const graph = instagramGraph;
const INSIGHT_TIMEOUT_MS = 12_000;
/** Figures that come from post insights. A refresh where Meta fails for a post keeps the ones it had. */
const INSIGHT_FIELDS = ['reach', 'saves', 'shares', 'views', 'interactions', 'reposts', 'follows', 'profileVisits', 'profileActivity', 'skipRate', 'averageWatchMs', 'totalWatchMs'] as const;

export async function fetchOwnedInstagram(
  accountId: string, token: string, options: { expectedUsername?: string; now?: Date; fetcher?: typeof fetch } = {},
): Promise<OwnedInstagramSnapshot> {
  if (!validInstagramId(accountId)) throw new OwnedInstagramError('Invalid Instagram account ID.');
  const { expectedUsername, now = new Date(), fetcher = fetch } = options;
  const profile = await graph<Profile>(token, accountId, { fields: 'id,username,followers_count,media_count' }, fetcher);
  if (!profile.data?.username || profile.data.id !== accountId) {
    throw new OwnedInstagramError(`Instagram profile unavailable. ${profile.issue ?? 'Meta did not return the selected account.'}`);
  }
  if (expectedUsername && profile.data.username.toLowerCase() !== expectedUsername) {
    throw new OwnedInstagramError('The saved listening account has changed. Set the owned Instagram account ID for this project.');
  }
  const until = Math.floor(now.getTime() / 1000);
  const range = { metric: 'reach', period: 'day', since: until - LOOKBACK * DAY / 1000, until };
  const mediaParams = {
    fields: 'id,caption,media_type,media_product_type,like_count,comments_count,timestamp,permalink',
    limit: OWNED_INSTAGRAM_MEDIA_LIMIT,
  };
  const [media, preliminaryReach, pages] = await Promise.all([
    graph<Edge<Media>>(token, `${accountId}/media`, mediaParams, fetcher),
    graph<Edge<Metric>>(token, `${accountId}/insights`, range, fetcher),
    graph<Edge<Page>>(token, 'me/accounts', { fields: 'name,instagram_business_account{id,username}', limit: 100 }, fetcher),
  ]);
  const reach = preliminaryReach.needsMetricType
    ? await graph<Edge<Metric>>(token, `${accountId}/insights`, { ...range, metric_type: 'time_series' }, fetcher)
    : preliminaryReach;
  const byDate = new Map<string, number>();
  for (const point of reach.data?.data?.find(({ name }) => name === 'reach')?.values ?? []) {
    const endDate = point.end_time?.slice(0, 10);
    const count = safeCount(point.value);
    if (endDate && /^\d{4}-\d{2}-\d{2}$/.test(endDate) && count !== null) byDate.set(endDate, count);
  }
  const dailyReach = [...byDate].sort(([a], [b]) => a.localeCompare(b))
    .map(([endDate, reach]) => ({ endDate, reach }));
  const issues = [
    reach.issue && `Daily reach: ${reach.issue}`,
    media.issue && `Recent posts and Reels: ${media.issue}`,
    pages.issue && `Facebook Page check: ${pages.issue}`,
  ].filter((issue): issue is string => Boolean(issue));
  const page = pages.data?.data?.find((entry) => entry.instagram_business_account?.id === accountId)?.name ?? null;
  const unique = new Map<string, Media>();
  const cursors = new Set<string>();
  let mediaPage = media.data;
  for (let index = 0; mediaPage && index < 3; index++) {
    for (const post of mediaPage.data ?? []) {
      if (validInstagramId(post.id)) unique.set(post.id, post);
    }
    const after = mediaPage.paging?.next ? mediaPage.paging.cursors?.after : undefined;
    const remaining = OWNED_INSTAGRAM_MEDIA_LIMIT - unique.size;
    if (!after || cursors.has(after) || remaining <= 0 || index === 2) break;
    cursors.add(after);
    const page = await graph<Edge<Media>>(token, `${accountId}/media`, { ...mediaParams, limit: remaining, after }, fetcher);
    if (page.issue) issues.push(`Additional owned posts: ${page.issue}`);
    mediaPage = page.data;
  }
  const latest = [...unique.values()].slice(0, OWNED_INSTAGRAM_MEDIA_LIMIT);
  // Bound the lifetime-insights fan-out and let slow or restricted posts return blanks.
  const posts: OwnedInstagramSnapshot['posts'] = [];
  let failedPosts = 0;
  // Fewer requests at once and more time each: a busy computer or a slow Meta otherwise times out and leaves posts blank.
  const concurrency = 5;
  const insights = (path: string, metric: string) => graph<Edge<Metric>>(token, path, { metric }, fetcher, INSIGHT_TIMEOUT_MS);
  for (let i = 0; i < latest.length; i += concurrency) {
    const batch = await Promise.all(latest.slice(i, i + concurrency).map(async (post) => {
      const format = instagramFormat(post.media_type, post.media_product_type, post.permalink);
      const baseMetrics = 'reach,saved,shares';
      const insightPath = `${post.id}/insights`;
      const extraMetrics = format === 'reel' ? 'reposts,reels_skip_rate' : 'reposts,follows,profile_visits,profile_activity';
      const full = `${baseMetrics},views,total_interactions,${extraMetrics}`;
      const [first, watch] = await Promise.all([
        insights(insightPath, full),
        format === 'reel' ? insights(insightPath, 'ig_reels_avg_watch_time,ig_reels_video_view_total_time') : null,
      ]);
      // A request that timed out or failed for another passing reason is asked once more.
      const expanded = first.issue && !first.unsupportedMetric ? await insights(insightPath, full) : first;
      // Meta rejects the whole request when a requested metric is unsupported.
      const smaller = expanded.issue && expanded.unsupportedMetric
        ? await insights(insightPath, `${baseMetrics},views`) : expanded;
      const result = smaller.issue && smaller.unsupportedMetric
        ? await insights(insightPath, baseMetrics) : smaller;
      if (result.issue) failedPosts++;
      function metric(name: string, data = result.data) {
        const entry = data?.data?.find((row) => row.name === name);
        return safeCount(entry?.values?.[0]?.value ?? entry?.total_value?.value);
      }
      return {
        id: post.id,
        date: post.timestamp && !Number.isNaN(Date.parse(post.timestamp)) ? new Date(post.timestamp).toISOString() : null,
        url: post.permalink && /^https:\/\/(?:www\.)?instagram\.com\//i.test(post.permalink) ? post.permalink : null,
        title: post.caption?.replace(/\s+/g, ' ').trim().slice(0, 115) || 'Instagram publication',
        format,
        likes: safeCount(post.like_count), comments: safeCount(post.comments_count),
        reach: metric('reach'), saves: metric('saved'), shares: metric('shares'),
        views: metric('views'), interactions: metric('total_interactions'), reposts: metric('reposts'),
        follows: metric('follows'), profileVisits: metric('profile_visits'), profileActivity: metric('profile_activity'), skipRate: metric('reels_skip_rate'),
        hashtags: [...new Set((post.caption?.match(/#[\p{L}\p{N}_]+/gu) ?? []).map((tag) => tag.slice(1).toLowerCase()))].slice(0, 30),
        averageWatchMs: watch?.data ? metric('ig_reels_avg_watch_time', watch.data) : null,
        totalWatchMs: watch?.data ? metric('ig_reels_video_view_total_time', watch.data) : null,
      };
    }));
    posts.push(...batch);
  }
  if (failedPosts) issues.push(`Meta could not provide lifetime insights for ${failedPosts} of ${posts.length} publications.`);
  return {
    checkedAt: now.toISOString(), username: profile.data.username,
    followers: safeCount(profile.data.followers_count), mediaCount: safeCount(profile.data.media_count),
    dailyReach, posts, page, issues,
  };
}

export async function refreshOwnedInstagram(project: Project, requestedAccount?: string) {
  const connection = await ownedInstagramConnection(project, requestedAccount);
  const token = await ownedInstagramToken(project.id, connection.accountId);
  if (!connection.accountId || !token) throw new OwnedInstagramError('Configure an Instagram professional account ID and Meta token.');
  const snapshot = await fetchOwnedInstagram(connection.accountId, token, {
    expectedUsername: connection.fallback ? 'one8globalstore' : undefined,
  });
  const mediaIssue = snapshot.issues.find((issue) => issue.startsWith('Recent posts and Reels:'));
  if (mediaIssue) throw new OwnedInstagramError(mediaIssue);
  const previous = new Map((await getOwnedInstagramSnapshot(project.id, connection.accountId))?.posts.map((post) => [post.id, post]) ?? []);
  for (const post of snapshot.posts) {
    const before = previous.get(post.id);
    if (before && INSIGHT_FIELDS.every((field) => post[field] === null)) for (const field of INSIGHT_FIELDS) post[field] = before[field] ?? null;
  }
  const db = await getDb();
  const [saved] = await db.insert(meta).values({ key: snapshotKey(project.id, connection.accountId), value: snapshot })
    .onConflictDoUpdate({
      target: meta.key,
      set: { value: sql`jsonb_set(excluded.value, '{posts}', (
        select coalesce(jsonb_agg(post order by post->>'date' desc nulls last, post->>'id'), '[]'::jsonb)
        from (
          select distinct on (post->>'id') post
          from jsonb_array_elements(coalesce(${meta.value}->'posts', '[]'::jsonb) || (excluded.value->'posts'))
            with ordinality as collected(post, position)
          order by post->>'id', position desc
        ) as latest
      ))` },
      setWhere: sql`coalesce(${meta.value}->>'checkedAt', '') <= excluded.value->>'checkedAt'`,
    }).returning({ value: meta.value });
  if (saved) return saved.value as OwnedInstagramSnapshot;
  return snapshot;
}
