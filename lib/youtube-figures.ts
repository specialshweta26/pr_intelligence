import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import { cfg } from '@/lib/connector-config';
import { fetchJson } from '@/lib/connectors/util';
import { getDb } from '@/lib/db';
import { mentions } from '@/lib/db/schema';

// Searches ask only for videos since the last read, so the views of older videos are brought up to date here:
// one request reads 50 videos' counters and costs 1 unit of the 10,000 a day, against 100 for a search.

/** Videos stop being refreshed this long after they were published, when their counters barely move. */
export const YOUTUBE_REFRESH_DAYS = 30;

type Statistics = { id: string; statistics?: { viewCount?: string; likeCount?: string; commentCount?: string } };

export async function refreshYoutubeFigures(projectId: number, now = new Date()) {
  const key = cfg('YOUTUBE_API_KEY');
  if (!key) return { videos: 0, updated: 0 };
  const db = await getDb();
  const videos = await db.select({ id: mentions.id, videoId: mentions.externalId }).from(mentions)
    .where(and(eq(mentions.projectId, projectId), eq(mentions.source, 'youtube'), gte(mentions.publishedAt, new Date(now.getTime() - YOUTUBE_REFRESH_DAYS * 86_400_000))));
  let updated = 0;
  for (let i = 0; i < videos.length; i += 50) {
    const batch = videos.slice(i, i + 50).filter(({ videoId }) => /^[\w-]{6,20}$/.test(videoId ?? ''));
    if (!batch.length) continue;
    const data = await fetchJson<{ items?: Statistics[] }>(`https://www.googleapis.com/youtube/v3/videos?part=statistics&id=${batch.map(({ videoId }) => videoId).join(',')}&key=${key}`);
    for (const { id: videoId, statistics: s } of data.items ?? []) {
      if (!s) continue;
      const views = Number(s.viewCount ?? 0), likes = Number(s.likeCount ?? 0), comments = Number(s.commentCount ?? 0);
      const ids = batch.filter((video) => video.videoId === videoId).map(({ id }) => id);
      await db.update(mentions).set({
        engagement: sql`coalesce(${mentions.engagement}, '{}'::jsonb) || ${JSON.stringify({ views, likes, comments })}::jsonb`,
        reach: views,
        engagementScore: sql`${likes} + 2 * ${comments} + 3 * coalesce((${mentions.engagement}->>'shares')::float8, 0) + ${views} / 200.0`,
      }).where(inArray(mentions.id, ids));
      updated += ids.length;
    }
  }
  return { videos: videos.length, updated };
}
