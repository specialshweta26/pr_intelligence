import { and, eq } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { mentions } from '@/lib/db/schema';
import type { IntelligenceScope } from '@/lib/intelligence-scope';
import { engineCovers } from '@/lib/youtube/jobs';
import { addDays } from '@/lib/youtube/windows';
import { coverage } from '@/lib/youtube/report';
import { youtubeSettings } from '@/lib/youtube/settings';

/**
 * Were enough of the comparison period's days searched on YouTube to compare with? Null when YouTube has nothing to say:
 * the brand has no videos, or they do not come from the engine that searches day by day.
 */
export async function youtubeCompared(projectId: number, scope: Pick<IntelligenceScope, 'previousStart' | 'start'>) {
  if (!await engineCovers(projectId)) return null;
  const [video] = await (await getDb()).select({ id: mentions.id }).from(mentions).where(and(eq(mentions.projectId, projectId), eq(mentions.source, 'youtube'))).limit(1);
  if (!video) return null;
  const days: string[] = [];
  for (let day = scope.previousStart; day < scope.start; day = addDays(day, 1)) days.push(day);
  const found = (await coverage([projectId], days, (await youtubeSettings()).termsPerSearch)).get(projectId);
  return [...found?.values() ?? []].filter((state) => state === 'done' || state === 'recheck').length >= days.length * 0.9;
}
