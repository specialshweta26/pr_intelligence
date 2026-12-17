import { and, eq, inArray } from 'drizzle-orm';
import { getDb, getMeta, setMeta } from '@/lib/db';
import { instagramAudienceItems } from '@/lib/db/schema';
import { audienceItemKey, saveInstagramAudienceItems, type AudienceItem } from '@/lib/instagram-audience';
import { instagramFormat } from '@/lib/instagram-formats';
import { collectTaggerProfiles } from '@/lib/instagram-profiles';
import { getOwnedInstagramAccounts, instagramGraph, ownedInstagramToken } from '@/lib/owned-instagram';

type Post = { id: string; username?: string; caption?: string; timestamp?: string; permalink?: string; media_type?: string; media_product_type?: string; like_count?: number; comments_count?: number };
type Page = { data?: Post[]; paging?: { next?: string; cursors?: { after?: string } } };
/** `after` marks where an unfinished reading of the last 90 days goes on. */
export type TagReading = { at: string; complete: boolean; after?: string; issue?: string };
const fields = 'id,username,caption,timestamp,permalink,media_type,media_product_type,like_count,comments_count';
const historyMs = 90 * 86_400_000;
/** Meta needs about half a second per post here, and refuses a page that takes it too long. */
const pageSizes = [10, 5, 2];
const keyFor = (projectId: number, accountId: string) => `instagram-tags:${projectId}:${accountId}`;
export const getTagReading = (projectId: number, accountId: string) => getMeta<TagReading>(keyFor(projectId, accountId));

async function readPage(token: string, accountId: string, after?: string) {
  let issue: string | undefined;
  for (const limit of pageSizes) {
    const result = await instagramGraph<Page>(token, `${accountId}/tags`, { fields, limit, ...(after ? { after } : {}) }, fetch, 25_000);
    if (Array.isArray(result.data?.data)) return { posts: result.data.data, next: result.data.paging?.next ? result.data.paging.cursors?.after : undefined };
    issue = result.issue ?? 'Meta returned an unexpected response.';
    // A missing permission or an expired position does not improve with a smaller page.
    if (/code (10|100|190|200)$/.test(issue)) break;
  }
  return { issue };
}

const running = new Map<string, Promise<TagReading & { saved: number }>>();

/**
 * Saves the posts by other people that tag this handle. Meta lists them roughly newest first, so each
 * run reads the newest pages until one holds nothing new, then goes on with the older ones it has not reached yet.
 */
export function collectTaggedPosts(project: { id: number }, accountId: string, token: string, { username, budgetMs = 35_000, now = new Date() }: { username?: string | null; budgetMs?: number; now?: Date } = {}) {
  const key = keyFor(project.id, accountId);
  const active = running.get(key);
  if (active) return active;
  const work = collect().finally(() => running.delete(key));
  running.set(key, work);
  return work;

  async function collect() {
    const started = Date.now();
    const before = await getMeta<TagReading>(key);
    const own = username?.toLowerCase();
    let saved = 0;
    async function save(posts: Post[]) {
      const items: AudienceItem[] = posts.filter((post) => post.username?.toLowerCase() !== own || !own).map((post) => ({
        id: post.id, source: 'tag', author: post.username, text: post.caption, timestamp: post.timestamp, mediaId: post.id,
        details: { url: post.permalink, likes: post.like_count, comments: post.comments_count, format: instagramFormat(post.media_type, post.media_product_type, post.permalink) },
      }));
      if (!items.length) return 0;
      const keys = items.map(audienceItemKey);
      const known = new Set((await (await getDb()).select({ key: instagramAudienceItems.itemKey }).from(instagramAudienceItems)
        .where(and(eq(instagramAudienceItems.projectId, project.id), eq(instagramAudienceItems.accountId, accountId), eq(instagramAudienceItems.source, 'tag'), inArray(instagramAudienceItems.itemKey, keys)))).map((row) => row.key));
      const rows = await saveInstagramAudienceItems(project.id, accountId, items, now);
      saved += rows.length;
      return rows.filter(({ itemKey }) => !known.has(itemKey)).length;
    }
    /** Reads on from a position. `latest` stops at posts that are already saved. */
    async function walk(from: string | undefined, latest: boolean): Promise<Pick<TagReading, 'complete' | 'after' | 'issue'>> {
      let after = from;
      let old = 0;
      for (let page = 0; ; page++) {
        if (Date.now() - started > budgetMs) return { complete: false, after };
        const { posts, next, issue } = await readPage(token, accountId, after);
        if (!posts) return { complete: false, after: issue?.endsWith('code 100') ? undefined : after, issue };
        const added = await save(posts);
        old = posts.every(({ timestamp }) => now.getTime() - Date.parse(timestamp ?? '') > historyMs) ? old + 1 : 0;
        if (!next || next === after || old === 2 || latest && page >= 2 && !added) return { complete: true };
        after = next;
        // A long first reading survives a restart of the server.
        if (!latest) await setMeta(key, { at: now.toISOString(), complete: false, after });
      }
    }
    const firstRun = !before || !before.complete && !before.after;
    let result = await walk(undefined, !firstRun);
    if (result.complete && before?.after) result = await walk(before.after, false);
    else if (!result.complete && !result.after && before && !firstRun) result = { ...result, complete: before.complete, after: before.after };
    const reading: TagReading = { at: now.toISOString(), ...result };
    await setMeta(key, reading);
    return { ...reading, saved };
  }
}

/** Tagged posts of every handle of the project, with the time a background reading may take. */
export async function refreshProjectTags(project: { id: number; name: string }, budgetMs: number) {
  const result = { saved: 0, issues: [] as string[] };
  for (const { accountId, username } of await getOwnedInstagramAccounts(project)) {
    const token = await ownedInstagramToken(project.id, accountId);
    if (!token) continue;
    const { saved, issue } = await collectTaggedPosts(project, accountId, token, { username, budgetMs });
    result.saved += saved;
    if (issue) result.issues.push(issue);
    const profiles = await collectTaggerProfiles(project, accountId, token);
    if (profiles.issue) result.issues.push(`follower counts: ${profiles.issue}`);
  }
  return result;
}
