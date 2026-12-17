import { getAgilitasScope, agilitasMentionWhere } from '@/lib/agilitas-scope-server';
import { and, asc, desc, eq, gte, isNotNull, sql } from 'drizzle-orm';
import { coverageUrl } from '@/lib/brand-events';
import { getBrandEvents, type ListeningFilters } from '@/lib/data';
import { getDb } from '@/lib/db';
import { mediaListContacts, mediaLists, mentions, prCampaigns, prPitches, prPlacements } from '@/lib/db/schema';
import { isPressRelease, nonEditorialSources, publicationName } from '@/lib/pr-intelligence';
import type { CoverageReview } from '@/lib/coverage-decision';
import { fold } from '@/lib/query-plan';

export type JournalistEvidence = {
  name: string;
  outlet: string;
  title: string;
  url: string;
  date: string;
  country: string | null;
};

export function positiveId(value: unknown) {
  const id = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  return typeof id === 'number' && Number.isInteger(id) && id > 0 && id <= 2147483647 ? id : undefined;
}

export function webUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

export function contactIdentity(name: string, outlet: string) {
  return JSON.stringify([fold(name), fold(outlet)]);
}

export function journalistEvidence(article: {
  author?: string | null; community?: string | null; url?: string | null; title?: string | null;
  country?: string | null; publishedAt: Date; source: string;
}): JournalistEvidence | null {
  const url = webUrl(article.url);
  const identity = { author: article.author ?? null, community: article.community ?? null, url, source: article.source };
  if (!url || isPressRelease(identity)) return null;
  const outlet = publicationName(identity);
  const raw = article.source === 'newsdata' ? article.community : article.author;
  const name = raw?.replace(/^by\s+/i, '').replace(/\s+/g, ' ').trim();
  if (!name || !article.title || name.includes('@') || fold(name) === fold(outlet)
    || fold(name) === fold(new URL(url).hostname.replace(/^www\./i, ''))
    || /^(?:staff(?: reporter| writer)?|news desk|web desk|editorial team|agencies|reuters|associated press|press trust of india|pti|ani|ians)$/i.test(name)) return null;
  return { name, outlet, url, title: article.title, date: article.publishedAt.toISOString().slice(0, 10), country: article.country ?? null };
}

export function uniqueJournalists(articles: JournalistEvidence[]) {
  const ranked = articles.sort((a, b) => b.date.localeCompare(a.date));
  const byIdentity = new Map<string, JournalistEvidence>();
  for (const article of ranked) {
    const key = contactIdentity(article.name, article.outlet);
    if (!byIdentity.has(key)) byIdentity.set(key, article);
  }
  return [...byIdentity.values()].slice(0, 24);
}

export async function searchJournalists(projectId: number, beat: string, country?: string) {
  const db = await getDb();
  const global = await getAgilitasScope();
  const since = new Date(Date.now() - 90 * 86400_000);
  const articleText = sql`lower(concat_ws(' ', ${mentions.title}, ${mentions.content}, ${mentions.topics}::text, ${mentions.articleText}))`;
  const rows = await db.select({
    author: mentions.author, community: mentions.community, source: mentions.source,
    url: mentions.url, title: mentions.title, publishedAt: mentions.publishedAt, country: mentions.country,
  }).from(mentions).where(and(
    eq(mentions.projectId, projectId), eq(mentions.kind, 'article'), global ? agilitasMentionWhere(global) : gte(mentions.publishedAt, since),
    isNotNull(mentions.url), isNotNull(mentions.author),
    sql`strpos(${articleText}, ${beat.toLowerCase()}) > 0`,
    country ? eq(mentions.country, country) : undefined,
  )).orderBy(desc(mentions.publishedAt)).limit(300);
  return rows.map(journalistEvidence).filter((item) => item !== null);
}

export async function getMediaLists(projectId: number) {
  const db = await getDb();
  return db.select().from(mediaLists).where(eq(mediaLists.projectId, projectId)).orderBy(asc(mediaLists.name));
}

export async function getMediaContacts(projectId: number, listId?: number) {
  const db = await getDb();
  const rows = await db.select({ contact: mediaListContacts, list: mediaLists.name })
    .from(mediaListContacts).innerJoin(mediaLists, eq(mediaListContacts.listId, mediaLists.id))
    .where(and(eq(mediaLists.projectId, projectId), listId ? eq(mediaLists.id, listId) : undefined))
    .orderBy(asc(mediaListContacts.name), asc(mediaLists.name));
  return rows;
}

export async function getCampaigns(projectId: number) {
  const db = await getDb();
  return db.select().from(prCampaigns).where(eq(prCampaigns.projectId, projectId)).orderBy(desc(prCampaigns.createdAt));
}

export async function getCampaignActivity(projectId: number, campaignId: number) {
  const db = await getDb();
  const scope = and(eq(prCampaigns.projectId, projectId), eq(prCampaigns.id, campaignId));
  const [pitches, placements] = await Promise.all([
    db.select({ pitch: prPitches }).from(prPitches).innerJoin(prCampaigns, eq(prPitches.campaignId, prCampaigns.id))
      .where(scope).orderBy(desc(prPitches.activityDate), desc(prPitches.id)),
    db.select({ placement: prPlacements }).from(prPlacements).innerJoin(prCampaigns, eq(prPlacements.campaignId, prCampaigns.id))
      .where(scope).orderBy(desc(prPlacements.publishedAt), desc(prPlacements.id)),
  ]);
  return { pitches: pitches.map(({ pitch }) => pitch), placements: placements.map(({ placement }) => placement) };
}

export function editorialEventItems<T extends {
  mention: Pick<typeof mentions.$inferSelect, 'kind' | 'source' | 'author' | 'community' | 'url'>;
  review?: CoverageReview | null;
}>(items: T[]) {
  return items.filter(({ mention, review }) => mention.kind === 'article' && !isPressRelease(mention, review)
    && !nonEditorialSources.includes(mention.source));
}

export function readEventFilters(days: unknown, country: unknown, query: unknown): ListeningFilters {
  const duration = positiveId(days);
  return {
    days: duration ? Math.min(duration, 90) : 90,
    country: typeof country === 'string' && /^(unknown|[a-z]{2})$/.test(country) ? country : undefined,
    queryId: typeof query === 'string' ? query.slice(0, 160) || undefined : undefined,
  };
}

export async function confirmCampaignPlacement(input: {
  projectId: number; campaignId: number; eventId: number; articleId: number;
  pitchId?: number; userId: number; filters: ListeningFilters;
}) {
  const db = await getDb();
  const [campaign] = await db.select({ id: prCampaigns.id }).from(prCampaigns)
    .where(and(eq(prCampaigns.id, input.campaignId), eq(prCampaigns.projectId, input.projectId)));
  if (!campaign) return { ok: false, msg: 'Campaign is unavailable.' };
  if (input.pitchId) {
    const [pitch] = await db.select({ id: prPitches.id, status: prPitches.status }).from(prPitches)
      .where(and(eq(prPitches.id, input.pitchId), eq(prPitches.campaignId, campaign.id)));
    if (!pitch || pitch.status === 'planned') return { ok: false, msg: 'Choose a pitch already sent for this campaign.' };
  }
  const events = await getBrandEvents(input.projectId, input.filters);
  const event = events.find(({ id }) => id === input.eventId);
  const item = event && editorialEventItems(event.items).find(({ mention }) => mention.id === input.articleId);
  if (!event || !item) return { ok: false, msg: 'This article is no longer in the event group. Reopen the event in Listening.' };
  const { mention } = item;
  const url = webUrl(mention.url);
  const coverageKey = coverageUrl(url) ?? `${mention.source}:${mention.externalId}`;
  const [placement] = await db.insert(prPlacements).values({
    campaignId: campaign.id, pitchId: input.pitchId, coverageKey, articleId: mention.id, eventTitle: event.title,
    title: (mention.title || mention.content).slice(0, 300) || 'Untitled article', outlet: publicationName(mention),
    url, publishedAt: mention.publishedAt, lead: event.one8 ? item.lead : null, confirmedBy: input.userId,
  }).onConflictDoNothing().returning({ id: prPlacements.id });
  return { ok: true, msg: placement ? 'Coverage confirmed.' : 'This article is already confirmed for the campaign.' };
}
