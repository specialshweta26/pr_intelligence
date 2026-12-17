import { and, desc, eq, gte, lt, sql } from 'drizzle-orm';
import { coverageDuplicates } from '@/lib/brand-events';
import { getBrandEvents } from '@/lib/data';
import { getDb } from '@/lib/db';
import { mentions, type projects } from '@/lib/db/schema';
import { isOne8Project, one8Coverage, one8Lead, type One8Lead } from '@/lib/one8-coverage';
import { publicationName } from '@/lib/pr-intelligence';

export function collectionTime(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) return null;
  const date = new Date(`${value}:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 16) === value ? date : null;
}

export function collectionRange(start: unknown, end: unknown, now = Date.now()) {
  const day = 86_400_000;
  const suppliedStart = collectionTime(start);
  const suppliedEnd = collectionTime(end);
  const to = suppliedEnd ?? new Date(Math.ceil(now / 60_000) * 60_000);
  const from = suppliedStart ?? new Date(to.getTime() - day);
  const invalid = Boolean((start && !suppliedStart) || (end && !suppliedEnd))
    || from >= to || to.getTime() - from.getTime() > day * 90;
  return { from, to, invalid };
}

export function countCollectionBy<T>(rows: readonly T[], label: (row: T) => string) {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const key = label(row);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

export async function collectedCoverage(project: typeof projects.$inferSelect, from: Date, to: Date, source?: string) {
  const db = await getDb();
  const one8 = isOne8Project(project);
  const [rows, events] = await Promise.all([
    db.select({
      mention: {
        id: mentions.id, source: mentions.source, kind: mentions.kind, externalId: mentions.externalId, title: mentions.title,
        content: mentions.content, author: mentions.author, community: mentions.community, url: mentions.url,
        publishedAt: mentions.publishedAt, fetchedAt: mentions.fetchedAt, country: mentions.country,
      },
      lead: one8 ? sql<One8Lead | null>`case when ${one8Coverage} then ${one8Lead} else null end` : sql<null>`null`,
    }).from(mentions).where(and(eq(mentions.projectId, project.id), eq(mentions.kind, 'article'),
      gte(mentions.fetchedAt, from), lt(mentions.fetchedAt, to), source ? eq(mentions.source, source) : undefined)).orderBy(desc(mentions.fetchedAt), desc(mentions.id)),
    getBrandEvents(project.id),
  ]);
  const eventArticles = events.flatMap((event) =>
    event.items.filter(({ mention }) => mention.kind === 'article').map(({ mention }) => ({ mention, event })));
  const eventByArticle = new Map<number, typeof events[number]>();
  for (const copies of coverageDuplicates([
    ...rows.map(({ mention }) => ({ mention, event: null })),
    ...eventArticles,
  ])) {
    const event = copies.find((copy) => copy.event)?.event;
    if (event) for (const { mention } of copies) eventByArticle.set(mention.id, event);
  }
  return {
    one8,
    unique: coverageDuplicates(rows).length,
    rows: rows.map(({ mention, lead }) => ({
      ...mention, lead, publication: publicationName(mention),
      event: eventByArticle.get(mention.id) ?? null,
    })),
  };
}
