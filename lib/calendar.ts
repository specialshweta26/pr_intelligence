import { eventLabel } from '@/lib/event-kinds';
import type { IntelligenceScope } from '@/lib/intelligence-scope';
import { getTimeline } from '@/lib/timeline';

export type ChartEvent = { id: number; day: string; title: string; label: string; href: string };

const istDayRange = (day: string) => {
  const from = Date.parse(`${day}T00:00:00+05:30`);
  return { evidenceFrom: new Date(from).toISOString(), evidenceTo: new Date(from + 86_400_000).toISOString() };
};

/**
 * Events to draw on a trend: everything the team added, and the AI-extracted ones marked notable or higher.
 * `brand` prefixes the title on charts that show several brands.
 */
export async function chartEvents(projectId: number, scope: Pick<IntelligenceScope, 'start' | 'end'>,
  evidence: (filters: { evidenceFrom: string; evidenceTo: string }) => string, brand?: string): Promise<ChartEvent[]> {
  const events = await getTimeline(projectId, { start: scope.start, end: scope.end });
  return events.filter(({ kind, importance }) => kind || importance >= 2)
    .map(({ id, eventDate, title, kind }) => ({ id, day: eventDate, title: brand ? `${brand}: ${title}` : title,
      label: eventLabel(kind), href: evidence(istDayRange(eventDate)) }))
    .sort((a, b) => a.day.localeCompare(b.day) || a.id - b.id);
}
