import { getAgilitasScope } from '@/lib/agilitas-scope-server';
import { and, desc, eq, gte, isNotNull, lte, inArray, or } from 'drizzle-orm';
import { getDb, getMeta, setMeta } from '@/lib/db';
import { mentions, timelineEvents } from '@/lib/db/schema';
import { callClaude, claudeAvailable, MODELS } from '@/lib/claude';
import { NEWS_SOURCES } from '@/lib/connectors';
import { coverageCacheSuffix, loadProjectCoverage } from '@/lib/one8-coverage';

export type TimelineEvent = typeof timelineEvents.$inferSelect;

const SYSTEM = `You are an analyst maintaining the historical timeline of a sector.
You receive the news headlines of the last 48 hours (with date). Extract ONLY the salient, datable events:
announcements, launches, acquisitions, regulatory decisions, notable controversies, important data/figures.
NOT generic topics, NOT opinions. At most 3 events; if there is nothing historic, return [].
For each event: { "date": "YYYY-MM-DD", "title": "crisp title in English (max 10 words)",
"description": "1 sentence of context in English", "importance": 1-3 (3 = turning point for the sector) }.
Respond ONLY with the JSON array.`;

/** Estrae gli eventi delle ultime 48h e li aggiunge alla cronologia (mai sostituita). */
export async function extractTimelineEvents(projectId: number): Promise<number> {
  const db = await getDb();
  if (!await claudeAvailable()) return 0;
  const startedAt = new Date();
  const { where: scope, revision } = await loadProjectCoverage(projectId);
  const key = `timeline:${projectId}${coverageCacheSuffix(revision)}`;
  const since = revision ? await getMeta<string>(key) : null;

  // Una estrazione al giorno basta
  const today = new Date(); today.setHours(0, 0, 0, 0);
  // Events added by the team do not count as today's extraction.
  const history = (await getTimeline(projectId, false)).filter((event) => !event.kind);
  if (history.some((event) => event.createdAt >= today)) return 0;

  const h48 = new Date(Date.now() - 48 * 3600_000);
  const news = await db.select({
    title: mentions.title, publishedAt: mentions.publishedAt, community: mentions.community,
  }).from(mentions)
    .where(and(
      scope,
      gte(mentions.publishedAt, h48),
      inArray(mentions.source, NEWS_SOURCES),
    ))
    .orderBy(desc(mentions.engagementScore), desc(mentions.publishedAt))
    .limit(60);
  if (news.length < 5) return 0;

  const existing = history.filter((event) => event.createdAt.getTime() >= Date.now() - 7 * 86400_000);

  const payload = news.filter((n) => n.title).map((n) => ({
    data: n.publishedAt.toISOString().slice(0, 10),
    titolo: n.title!.slice(0, 150),
    testata: n.community,
  }));
  const text = await callClaude(
    MODELS.haiku, 'timeline_eventi', SYSTEM,
    `${existing.length ? `Events already recorded recently (do NOT repeat them): ${existing.map((e) => e.title).join(' | ')}\n\n` : ''}News:\n${JSON.stringify(payload).slice(0, 9000)}`,
    700, true,
  );
  if (!text) return 0;

  let events: { date: string; title: string; description?: string; importance?: number }[] = [];
  try {
    const start = text.indexOf('[');
    events = JSON.parse(text.slice(start, text.lastIndexOf(']') + 1));
  } catch {
    return 0;
  }

  let created = 0;
  for (const e of events.slice(0, 3)) {
    if (!e.title || !/^\d{4}-\d{2}-\d{2}$/.test(e.date ?? '')) continue;
    await db.insert(timelineEvents).values({
      projectId,
      createdAt: startedAt,
      eventDate: e.date,
      title: e.title.slice(0, 200),
      description: e.description?.slice(0, 400) ?? null,
      importance: Math.max(1, Math.min(3, Number(e.importance) || 1)),
    });
    created++;
  }
  if (revision && created && !since) await setMeta(key, startedAt.toISOString());
  return created;
}

export async function getTimeline(projectId: number, useFilters: boolean | { start: string; end: string } = true): Promise<TimelineEvent[]> {
  const global = useFilters === true ? await getAgilitasScope() : null;
  if (global?.source) return [];
  const filters = typeof useFilters === 'object' ? useFilters : global;
  const db = await getDb();
  const { revision, updatedAt } = await loadProjectCoverage(projectId, 'unfiltered');
  const since = revision && await getMeta<string>(`timeline:${projectId}${coverageCacheSuffix(revision)}`);
  return db.select().from(timelineEvents)
    .where(and(eq(timelineEvents.projectId, projectId),
      filters ? gte(timelineEvents.eventDate, filters.start) : undefined,
      filters ? lte(timelineEvents.eventDate, filters.end) : undefined,
      // Extracted events belong to the query that found them. Team events always stay.
      revision ? or(isNotNull(timelineEvents.kind), since
        ? gte(timelineEvents.createdAt, new Date(Math.max(Date.parse(since), updatedAt ? Date.parse(updatedAt) : 0))) : undefined) : undefined))
    .orderBy(desc(timelineEvents.eventDate), desc(timelineEvents.importance))
    .limit(typeof useFilters === 'object' ? 400 : 120);
}
