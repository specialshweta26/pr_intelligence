import { and, eq, gte, lt, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { instagramAudienceItems } from '@/lib/db/schema';
import { audienceSentiments, audienceSources, type AudienceSentiment, type AudienceSource, type AudienceTopic } from '@/lib/instagram-audience-topics';
import { instagramPeriod } from '@/lib/instagram-format-report';
import type { InstagramFormat } from '@/lib/instagram-formats';

export const audienceFormats = ['image', 'reel', 'carousel'] as const;
type ComparedFormat = typeof audienceFormats[number];
const counts = () => ({ positive: 0, negative: 0, neutral: 0, mixed: 0, unclassified: 0 });
const formatCounts = () => ({ image: 0, reel: 0, carousel: 0 });

type ReportItem = {
  week: string; source: AudienceSource; mentioned: boolean; format: InstagramFormat;
  sentiment: AudienceSentiment; topics: AudienceTopic[];
};

export function summarizeInstagramAudience(items: ReportItem[], weeks: string[]) {
  const weekly = new Map(weeks.map((week) => [week, { week, ...counts() }]));
  const sources: Record<AudienceSource, number> = { comment: 0, reply: 0, dm: 0, mention: 0, tag: 0 };
  const formats = { image: { total: 0, ...counts() }, reel: { total: 0, ...counts() }, carousel: { total: 0, ...counts() } };
  const topTopics = { positive: new Map<string, { topic: string; total: number; formats: Record<ComparedFormat, number> }>(),
    negative: new Map<string, { topic: string; total: number; formats: Record<ComparedFormat, number> }>() };
  let outsideComparison = 0;
  for (const item of items) {
    const week = weekly.get(item.week);
    if (!week) continue;
    week[item.sentiment]++;
    sources[item.source]++;
    if (item.mentioned && item.source !== 'mention') sources.mention++;
    const format = item.format === 'image' || item.format === 'reel' || item.format === 'carousel' ? item.format : null;
    if (format) {
      formats[format].total++;
      formats[format][item.sentiment]++;
    } else outsideComparison++;
    const seen = new Set<string>();
    for (const { name, sentiment } of item.topics) {
      if (sentiment !== 'positive' && sentiment !== 'negative') continue;
      const key = `${sentiment}:${name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const topics = topTopics[sentiment];
      const value = topics.get(name) ?? { topic: name, total: 0, formats: formatCounts() };
      value.total++;
      if (format) value.formats[format]++;
      topics.set(name, value);
    }
  }
  const ranked = (type: keyof typeof topTopics) => [...topTopics[type].values()]
    .sort((a, b) => b.total - a.total || a.topic.localeCompare(b.topic)).slice(0, 8);
  const byWeek = [...weekly.values()];
  const totals = counts();
  for (const row of byWeek) for (const sentiment of audienceSentiments) totals[sentiment] += row[sentiment];
  return {
    byWeek, totals, formats, outsideComparison, sources: audienceSources.map((source) => ({ source, count: sources[source] })),
    positive: ranked('positive'), negative: ranked('negative'),
    total: Object.values(totals).reduce((sum, count) => sum + count, 0),
  };
}

export async function getInstagramAudienceReport(projectId: number, accountId: string, days: number, now?: Date) {
  const period = instagramPeriod(days, now);
  const db = await getDb();
  const items = await db.select({
    week: sql<string>`to_char(date_trunc('week', ${instagramAudienceItems.publishedAt} at time zone 'Asia/Kolkata'), 'YYYY-MM-DD')`,
    source: instagramAudienceItems.source, mentioned: instagramAudienceItems.mentioned, format: instagramAudienceItems.format,
    sentiment: instagramAudienceItems.sentiment, topics: instagramAudienceItems.topics,
  }).from(instagramAudienceItems).where(and(eq(instagramAudienceItems.projectId, projectId),
    eq(instagramAudienceItems.accountId, accountId), gte(instagramAudienceItems.publishedAt, period.startsAt),
    lt(instagramAudienceItems.publishedAt, period.endsAt)));
  return summarizeInstagramAudience(items, period.weeks);
}
