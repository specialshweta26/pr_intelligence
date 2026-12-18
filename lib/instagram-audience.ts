import { createHash } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { getDb, getMeta, setMeta } from '@/lib/db';
import { instagramAudienceItems } from '@/lib/db/schema';
import { getOwnedInstagramAccounts, instagramGraph, ownedInstagramConnection, ownedInstagramToken, validInstagramId } from '@/lib/owned-instagram';
import { classifyInstagramAudience, type AudienceSource } from '@/lib/instagram-audience-topics';
import { instagramFormat, type InstagramFormat } from '@/lib/instagram-formats';
import { collectTaggedPosts } from '@/lib/instagram-tags';

type Project = { id: number; name: string };
export type AudienceCoverage = { count: number; issue?: string; partial?: boolean };
export type AudienceRefresh = { at: string; checkedPosts: number; sources: Record<AudienceSource, AudienceCoverage> };
type Edge<T> = { data?: T[]; paging?: { next?: string; cursors?: { after?: string } } };
type Comment = { id: string; text?: string; timestamp?: string; username?: string; from?: { id?: string; username?: string }; replies?: Edge<Comment> };
type Media = { id: string; caption?: string; timestamp?: string; media_type?: string; media_product_type?: string; permalink?: string };
type Message = { id: string; message?: string; created_time?: string; from?: { id?: string; username?: string }; attachments?: Edge<{ ig_post_media_id?: string }> };
type Page = { id: string; access_token?: string; instagram_business_account?: { id?: string } };
type Conversation = { id: string };
/** A post by someone else. Meta leaves out the likes when its author hides them. */
export type TaggedDetails = { url?: string; likes?: number; comments?: number; format?: InstagramFormat;
  /** The same comment by the same person on other posts, kept as one comment (see `collapseRepeats`). */
  repeats?: { mediaId?: string; at: string }[] };
export type AudienceItem = { details?: TaggedDetails; author?: string; id: string; source: AudienceSource; text?: string; timestamp?: string; format?: InstagramFormat; mediaId?: string; mediaCaption?: boolean };
const commentFields = 'id,text,timestamp,username,from';
const historyDays = 90;
/** Pages of 50 comments read on each post. */
const commentPages = 10;
const reportKey = (projectId: number, accountId: string) => `instagram-audience:refresh:${projectId}:${accountId}`;
export const audienceItemKey = ({ id, source, mediaCaption }: Pick<AudienceItem, 'id' | 'source' | 'mediaCaption'>) => {
  const domain = source === 'dm' ? 'dm' : source === 'tag' || mediaCaption ? 'media' : 'comment';
  return `${domain}:${createHash('sha256').update(id).digest('hex')}`;
};

export const getInstagramAudienceRefresh = (projectId: number, accountId: string) =>
  getMeta<AudienceRefresh>(reportKey(projectId, accountId));

export async function saveInstagramAudienceItems(projectId: number, accountId: string, items: AudienceItem[], now = new Date()) {
  const rows = new Map<string, typeof instagramAudienceItems.$inferInsert>();
  for (const item of items) {
    const text = item.text?.trim() ?? '';
    const publishedAt = new Date(item.timestamp ?? '');
    const age = now.getTime() - publishedAt.getTime();
    // A tagged post counts even without a caption.
    if (!text && item.source !== 'tag' || !item.id || !Number.isFinite(age) || age < -60_000 || age > historyDays * 86_400_000) continue;
    const itemKey = audienceItemKey(item);
    const previous = rows.get(itemKey);
    const format = item.format ?? 'unknown';
    const row = {
      projectId, accountId, itemKey, publishedAt, source: item.source,
      mediaId: item.mediaId, format, mentioned: item.source === 'mention',
      body: item.source === 'dm' ? null : text.slice(0, 4000) || null,
      author: item.source === 'dm' ? null : item.author ?? null,
      details: item.details ?? null,
      ...classifyInstagramAudience(text.slice(0, 4000)),
    };
    rows.set(itemKey, {
      ...row,
      mentioned: row.mentioned || Boolean(previous?.mentioned),
      source: previous && item.source === 'mention' ? previous.source : row.source,
      format: previous && format === 'unknown' ? previous.format : format,
      mediaId: item.mediaId ?? previous?.mediaId,
      details: row.details ?? previous?.details,
    });
  }
  const db = await getDb();
  const unique = await collapseRepeats(projectId, accountId, [...rows.values()]);
  for (let index = 0; index < unique.length; index += 250) {
    await db.insert(instagramAudienceItems).values(unique.slice(index, index + 250)).onConflictDoUpdate({
      target: [instagramAudienceItems.projectId, instagramAudienceItems.accountId, instagramAudienceItems.itemKey],
      set: {
        source: sql`case when excluded.source = 'mention' then ${instagramAudienceItems.source} else excluded.source end`,
        mentioned: sql`${instagramAudienceItems.mentioned} or excluded.mentioned`,
        mediaId: sql`coalesce(excluded.media_id, ${instagramAudienceItems.mediaId})`,
        format: sql`case when excluded.format = 'unknown' then ${instagramAudienceItems.format} else excluded.format end`,
        body: sql`excluded.body`, author: sql`coalesce(excluded.author, ${instagramAudienceItems.author})`,
        details: sql`coalesce(excluded.details, ${instagramAudienceItems.details})`,
        sentiment: sql`excluded.sentiment`, topics: sql`excluded.topics`, publishedAt: sql`excluded.published_at`,
      },
    });
  }
  return unique;
}

type AudienceRow = typeof instagramAudienceItems.$inferInsert;
/** Long enough to be one message pasted around, not a short reaction many people write. */
const REPEAT_MIN_LENGTH = 40;
const REPEAT_WINDOW_MS = 7 * 86_400_000;
const repeatKey = (row: Pick<AudienceRow, 'source' | 'author' | 'body'>) => {
  const text = row.body?.toLowerCase().replace(/\s+/g, ' ').trim() ?? '';
  if (!['comment', 'reply'].includes(row.source) || !row.author || text.length < REPEAT_MIN_LENGTH) return null;
  return `${row.author.toLowerCase()}\n${text}`;
};

/**
 * One person pasting the same comment on several posts is one piece of feedback, not several: it would otherwise
 * count, and show, once per post. The first copy stays, with the others listed in `details.repeats`; later copies
 * within 7 days are not kept. Comments already saved count too, so a refresh never brings the copies back.
 */
export async function collapseRepeats(projectId: number, accountId: string, incoming: AudienceRow[]) {
  const keyed = incoming.filter((row) => repeatKey(row));
  if (!keyed.length) return incoming;
  const db = await getDb();
  const authors = [...new Set(keyed.map((row) => row.author!.toLowerCase()))];
  const saved = await db.select().from(instagramAudienceItems).where(and(eq(instagramAudienceItems.projectId, projectId),
    eq(instagramAudienceItems.accountId, accountId), inArray(sql`lower(${instagramAudienceItems.author})`, authors)));
  const incomingKeys = new Set(incoming.map((row) => row.itemKey));
  const groups = new Map<string, AudienceRow[]>();
  for (const row of [...saved.filter((row) => !incomingKeys.has(row.itemKey)), ...keyed]) {
    const key = repeatKey(row);
    if (key) groups.set(key, [...groups.get(key) ?? [], row]);
  }
  const dropped = new Set<string>();
  const keepers = new Map<string, AudienceRow>();
  for (const group of groups.values()) {
    group.sort((a, b) => new Date(a.publishedAt!).getTime() - new Date(b.publishedAt!).getTime() || a.itemKey!.localeCompare(b.itemKey!));
    let first: AudienceRow | null = null;
    for (const row of group) {
      if (!first || new Date(row.publishedAt!).getTime() - new Date(first.publishedAt!).getTime() > REPEAT_WINDOW_MS) {
        first = row;
        // A first copy saved before keeps the copies it already listed.
        first.details = { ...(first.details as TaggedDetails | null), repeats: [...((first.details as TaggedDetails | null)?.repeats ?? [])] };
        keepers.set(first.itemKey!, first);
        continue;
      }
      const repeats = (first.details as TaggedDetails).repeats!;
      const at = new Date(row.publishedAt!).toISOString();
      if (!repeats.some((seen) => seen.mediaId === (row.mediaId ?? undefined) && seen.at === at)) repeats.push({ mediaId: row.mediaId ?? undefined, at });
      dropped.add(row.itemKey!);
    }
  }
  for (const keeper of keepers.values()) {
    const details = keeper.details as TaggedDetails;
    if (!details.repeats?.length) delete details.repeats;
    keeper.details = Object.keys(details).length ? details : null;
  }
  // Copies saved before are removed; first copies saved before get their list of repeats.
  const savedCopies = saved.filter((row) => dropped.has(row.itemKey)).map((row) => row.itemKey);
  if (savedCopies.length) {
    await db.delete(instagramAudienceItems).where(and(eq(instagramAudienceItems.projectId, projectId),
      eq(instagramAudienceItems.accountId, accountId), inArray(instagramAudienceItems.itemKey, savedCopies)));
  }
  for (const keeper of keepers.values()) {
    if (incomingKeys.has(keeper.itemKey!)) continue;
    await db.update(instagramAudienceItems).set({ details: keeper.details ?? null }).where(and(eq(instagramAudienceItems.projectId, projectId),
      eq(instagramAudienceItems.accountId, accountId), eq(instagramAudienceItems.itemKey, keeper.itemKey!)));
  }
  return incoming.filter((row) => !dropped.has(row.itemKey!));
}

async function readEdge<T>(token: string, path: string, params: Record<string, string | number>, limit: number) {
  const items: T[] = [];
  const seen = new Set<string>();
  let after: string | undefined;
  for (let page = 0; page < limit; page++) {
    const result = await instagramGraph<Edge<T>>(token, path, { ...params, ...(after ? { after } : {}) });
    if (result.issue || !Array.isArray(result.data?.data)) {
      return { items, issue: result.issue ?? 'Meta returned an unexpected response.', partial: items.length > 0 };
    }
    items.push(...result.data.data);
    if (!result.data.paging?.next) return { items, partial: false };
    after = result.data.paging.cursors?.after;
    if (!after || seen.has(after)) return { items, partial: true };
    seen.add(after);
  }
  return { items, partial: true };
}

async function batches<T, R>(values: T[], size: number, work: (value: T) => Promise<R>) {
  const results: R[] = [];
  for (let index = 0; index < values.length; index += size) {
    results.push(...await Promise.all(values.slice(index, index + size).map(work)));
  }
  return results;
}

function ownComment(comment: Comment, accountId: string, username: string) {
  return comment.from?.id === accountId || (comment.from?.username ?? comment.username)?.toLowerCase() === username;
}

async function readComments(token: string, accountId: string, username: string) {
  const media = await readEdge<Media>(token, `${accountId}/media`, {
    fields: 'id,media_type,media_product_type,permalink', limit: 50,
  }, 1);
  const posts = media.items.filter(({ id }) => validInstagramId(id)).slice(0, 50);
  const byMedia = new Map(posts.map((post) => [post.id, instagramFormat(post.media_type, post.media_product_type, post.permalink)]));
  // Stop early when the token cannot read comments, so an unavailable permission
  // does not fan out into a request for every post.
  async function commentsOn(post: Media) {
    return readEdge<Comment>(token, `${post.id}/comments`, {
      fields: `${commentFields},replies.limit(25){${commentFields}}`, limit: 50,
    }, commentPages);
  }
  const first = posts[0] ? await commentsOn(posts[0]) : undefined;
  const remaining = first?.issue && !first.items.length ? [] : await batches(posts.slice(1), 12, commentsOn);
  const groups = first ? [first, ...remaining] : [];
  const items: AudienceItem[] = [];
  const own: string[] = [];
  const extraReplies: { id: string; mediaId: string; after: string }[] = [];
  let moreReplies = false;
  function addComment(comment: Comment, mediaId: string, source: 'comment' | 'reply') {
    if (ownComment(comment, accountId, username)) own.push(audienceItemKey({ id: comment.id, source }));
    else items.push({
      id: comment.id, source, author: comment.from?.username ?? comment.username, text: comment.text, timestamp: comment.timestamp, mediaId, format: byMedia.get(mediaId),
    });
  }
  groups.forEach(({ items: comments }, index) => {
    const mediaId = posts[index].id;
    for (const comment of comments) {
      addComment(comment, mediaId, 'comment');
      for (const reply of comment.replies?.data ?? []) addComment(reply, mediaId, 'reply');
      if (comment.replies?.paging?.next) {
        const after = comment.replies.paging.cursors?.after;
        if (after && validInstagramId(comment.id)) extraReplies.push({ id: comment.id, mediaId, after });
        else moreReplies = true;
      }
    }
  });
  const replyPages = await batches(extraReplies.slice(0, 16), 12, async ({ id, mediaId, after }) => {
    const result = await readEdge<Comment>(token, `${id}/replies`, { fields: commentFields, limit: 50, after }, 1);
    for (const reply of result.items) addComment(reply, mediaId, 'reply');
    return result;
  });
  const issue = media.issue ?? groups.find((group) => group.issue)?.issue;
  const partial = media.partial || groups.some((group) => group.partial || group.issue) && groups.some((group) => !group.issue || group.items.length > 0);
  const repliesPartial = partial || moreReplies || extraReplies.length > 16 || replyPages.some((result) => result.issue || result.partial);
  return { items, own, byMedia, checked: groups.filter((group) => !group.issue || group.items.length).length, issue, partial, repliesPartial };
}

async function readMessages(token: string, accountId: string, username: string) {
  const pageToken = process.env.INSTAGRAM_PAGE_ACCESS_TOKEN?.trim();
  const pages = await readEdge<Page>(token, 'me/accounts', { fields: 'id,access_token,instagram_business_account{id}', limit: 100 }, 2);
  const matches = (entry: Page) => entry.instagram_business_account?.id === accountId && validInstagramId(entry.id);
  let page = pages.items.find((entry) => matches(entry) && entry.access_token);
  let fallbackIssue: string | undefined;
  if (!page && pageToken) {
    const fallback = await instagramGraph<Page>(pageToken, 'me', { fields: 'id,instagram_business_account{id}' });
    if (fallback.data && matches(fallback.data)) page = { ...fallback.data, access_token: pageToken };
    else fallbackIssue = fallback.issue;
  }
  const access = page?.access_token;
  if (!page || !access) {
    return { items: [] as Message[], issue: pages.issue ?? fallbackIssue
      ?? 'Meta did not provide a messaging Page token for this Instagram account.', partial: pages.partial };
  }
  const conversations = await readEdge<Conversation>(access, `${page.id}/conversations`, { platform: 'instagram', fields: 'id', limit: 20 }, 1);
  const threads = conversations.items.filter(({ id }) => /^[a-zA-Z0-9_:.=-]{1,160}$/.test(id)).slice(0, 20);
  const results = await batches(threads, 10, ({ id }) => readEdge<Message>(access, `${encodeURIComponent(id)}/messages`, {
    fields: 'id,message,from,created_time,attachments', limit: 20,
  }, 1));
  const items = results.flatMap((result) => result.items).filter((message) => Boolean(message.from?.id)
    && message.from?.id !== accountId && message.from?.id !== page.id && message.from?.username?.toLowerCase() !== username);
  return {
    items, issue: conversations.issue ?? results.find((result) => result.issue)?.issue,
    partial: conversations.partial || results.some((result) => result.partial || result.issue && items.length > 0),
  };
}

export async function refreshInstagramAudience(project: Project, requestedAccount?: string) {
  const connection = await ownedInstagramConnection(project, requestedAccount);
  const token = await ownedInstagramToken(project.id, connection.accountId);
  if (!connection.accountId || !token) throw new Error('Connect an owned Instagram account and Meta token first.');
  const accountId = connection.accountId;
  const profile = await instagramGraph<{ id: string; username: string }>(token, accountId, { fields: 'id,username' });
  const username = profile.data?.username?.toLowerCase();
  if (!username || profile.data?.id !== accountId || connection.fallback && username !== 'one8globalstore') {
    throw new Error('Meta could not verify the Instagram account for this project.');
  }
  const now = new Date();
  const [comments, tags, messages] = await Promise.all([
    readComments(token, accountId, username),
    collectTaggedPosts(project, accountId, token, { username, now }),
    readMessages(token, accountId, username),
  ]);
  const dm: AudienceItem[] = messages.items.map((message) => {
    const linked = message.attachments?.data?.find((entry) => comments.byMedia.has(entry.ig_post_media_id ?? ''))?.ig_post_media_id;
    return { id: message.id, source: 'dm', text: message.message, timestamp: message.created_time, mediaId: linked, format: linked ? comments.byMedia.get(linked) : undefined };
  });
  const rows = await saveInstagramAudienceItems(project.id, accountId, [...comments.items, ...dm], now);
  // Until Meta shared usernames, the brand's own replies were saved as if someone else wrote them.
  const db = await getDb();
  for (let index = 0; index < comments.own.length; index += 500) {
    await db.delete(instagramAudienceItems).where(and(eq(instagramAudienceItems.projectId, project.id), eq(instagramAudienceItems.accountId, accountId),
      inArray(instagramAudienceItems.itemKey, comments.own.slice(index, index + 500))));
  }
  const count = (source: AudienceSource) => rows.filter((row) => row.source === source).length;
  const report: AudienceRefresh = {
    at: now.toISOString(), checkedPosts: comments.checked,
    sources: {
      comment: { count: count('comment'), issue: comments.issue, partial: comments.partial },
      reply: { count: count('reply'), issue: comments.issue, partial: comments.repliesPartial },
      dm: { count: count('dm'), issue: messages.issue, partial: messages.partial },
      tag: { count: tags.saved, issue: tags.issue, partial: !tags.complete },
      mention: { count: 0 },
    },
  };
  await setMeta(reportKey(project.id, accountId), report);
  return report;
}

/** Conversations on every owned account of the project. One account failing does not stop the others. */
export async function refreshProjectAudience(project: Project) {
  const result = { items: 0, refreshed: 0, failed: 0 };
  for (const { accountId } of await getOwnedInstagramAccounts(project)) {
    if (!await ownedInstagramToken(project.id, accountId)) continue;
    try {
      const { sources } = await refreshInstagramAudience(project, accountId);
      result.items += Object.values(sources).reduce((sum, { count }) => sum + count, 0);
      result.refreshed++;
    } catch (error) {
      result.failed++;
      console.error(`[instagram] conversations failed for "${project.name}":`, error instanceof Error ? error.message : 'unknown error');
    }
  }
  return result;
}

export async function saveInstagramMention(project: Project, accountId: string, mediaId: string, commentId?: string, expectedUsername?: string) {
  if (!validInstagramId(mediaId) || commentId && !validInstagramId(commentId)) return;
  const token = await ownedInstagramToken(project.id, accountId);
  if (!token) throw new Error('Meta token unavailable.');
  const expression = commentId ? `mentioned_comment.comment_id(${commentId}){id,text,timestamp,username}`
    : `mentioned_media.media_id(${mediaId}){id,caption,timestamp,username}`;
  const result = await instagramGraph<{
    username?: string; mentioned_comment?: Comment; mentioned_media?: Media & { username?: string };
  }>(token, accountId, { fields: `username,${expression}` });
  if (result.issue) throw new Error(result.issue);
  const username = result.data?.username?.toLowerCase();
  if (!username || expectedUsername && username !== expectedUsername) return;
  const comment = result.data?.mentioned_comment;
  const media = result.data?.mentioned_media;
  if (commentId && comment?.id !== commentId || !commentId && media?.id !== mediaId) return;
  const author = comment ? comment.from?.username ?? comment.username : media?.username;
  if (author?.toLowerCase() === username) return;
  // A caption mention and a tag on the same media share one report item.
  const item: AudienceItem = commentId ? { id: commentId, source: 'mention', text: comment?.text, timestamp: comment?.timestamp, mediaId }
    : { id: mediaId, source: 'mention', text: media?.caption, timestamp: media?.timestamp, mediaId, mediaCaption: true };
  const post = await instagramGraph<Media & { owner?: { id?: string } }>(token, mediaId, { fields: 'id,owner,media_type,media_product_type,permalink' });
  if (post.data?.owner?.id === accountId) item.format = instagramFormat(post.data.media_type, post.data.media_product_type, post.data.permalink);
  await saveInstagramAudienceItems(project.id, accountId, [item]);
}
