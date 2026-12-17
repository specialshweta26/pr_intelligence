import { and, eq, gte, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { mentions, projects } from '@/lib/db/schema';
import { instagramReelPermalink, type InstagramFormat } from '@/lib/instagram-formats';
import type { OwnedInstagramSnapshot } from '@/lib/owned-instagram';
import { projectCoverage } from '@/lib/one8-coverage';

const DAY = 86_400_000;
const localDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata' });

export type InstagramFormatWeek = {
  week: string;
  format: InstagramFormat;
  posts: number;
  likes: number | null;
  comments: number | null;
};

function startOfWeek(day: string) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return date.toISOString().slice(0, 10);
}

export function instagramPeriod(days: number, now = new Date()) {
  const firstDay = localDay.format(new Date(now.getTime() - (days - 1) * DAY));
  const lastDay = localDay.format(now);
  return {
    firstDay,
    startsAt: new Date(`${firstDay}T00:00:00+05:30`),
    endsAt: new Date(Date.parse(`${lastDay}T00:00:00+05:30`) + DAY),
    weeks: Array.from({
      length: 1 + Math.round((Date.parse(startOfWeek(lastDay)) - Date.parse(startOfWeek(firstDay))) / (7 * DAY)),
    }, (_, index) => new Date(Date.parse(startOfWeek(firstDay)) + index * 7 * DAY).toISOString().slice(0, 10)),
  };
}

export async function publicInstagramFormats(project: typeof projects.$inferSelect, period: ReturnType<typeof instagramPeriod>, market?: string) {
  const db = await getDb();
  const { where } = projectCoverage(project, market);
  return db.select({
    week: sql<string>`to_char(date_trunc('week', ${mentions.publishedAt} at time zone 'Asia/Kolkata'), 'YYYY-MM-DD')`,
    format: sql<InstagramFormat>`coalesce(${mentions.instagramFormat},
      case when ${mentions.url} ~* ${instagramReelPermalink} then 'reel' else 'unknown' end)`,
    posts: sql<number>`count(*)::int`,
    likes: sql<number | null>`sum((${mentions.engagement}->>'likes')::numeric)::float8`,
    comments: sql<number | null>`sum((${mentions.engagement}->>'comments')::numeric)::float8`,
  }).from(mentions).where(and(where, eq(mentions.source, 'instagram'), eq(mentions.kind, 'post'),
    gte(mentions.publishedAt, period.startsAt), sql`${mentions.publishedAt} < ${period.endsAt.toISOString()}`))
    .groupBy(sql`1, 2`).orderBy(sql`1, 2`);
}

export function ownedInstagramFormat(post: OwnedInstagramSnapshot['posts'][number]): InstagramFormat {
  switch (post.format.toLowerCase()) {
    case 'image': return 'image';
    case 'video': return 'video';
    case 'carousel': return 'carousel';
    case 'reel': return 'reel';
    default: return 'unknown';
  }
}

export function ownedInstagramFormats(posts: OwnedInstagramSnapshot['posts'], period: ReturnType<typeof instagramPeriod>) {
  const groups = new Map<string, InstagramFormatWeek>();
  for (const post of posts) {
    if (!post.date) continue;
    const published = new Date(post.date);
    if (published < period.startsAt || published >= period.endsAt) continue;
    const week = startOfWeek(localDay.format(published));
    const format = ownedInstagramFormat(post);
    const key = `${week}:${format}`;
    const row = groups.get(key) ?? { week, format, posts: 0, likes: null, comments: null };
    row.posts++;
    if (post.likes != null) row.likes = (row.likes ?? 0) + post.likes;
    if (post.comments != null) row.comments = (row.comments ?? 0) + post.comments;
    groups.set(key, row);
  }
  return [...groups.values()].sort((a, b) => a.week.localeCompare(b.week) || a.format.localeCompare(b.format));
}
