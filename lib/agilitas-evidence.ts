import { agilitasParams, type AgilitasScope } from '@/lib/agilitas-scope';

export function agilitasEvidenceHref(
  projectId: number, scope: AgilitasScope | null, filters: Record<string, string | number | undefined> = {},
  path = '/intelligence/evidence',
) {
  const params = scope ? agilitasParams({ ...scope, brand: projectId }) : new URLSearchParams({ brand: String(projectId) });
  for (const [key, value] of Object.entries(filters)) if (value !== undefined) params.set(key, String(value));
  return `${path}?${params}`;
}

export function topicPostsHref(
  topic: string, options: { projectId?: number; scope?: AgilitasScope | null; community?: string | null; source?: string; days?: number; kind?: 'article' | 'post'; country?: string } = {},
) {
  const { projectId, scope, community, source, days, kind, country } = options;
  const params = scope ? agilitasParams(scope) : new URLSearchParams();
  if (projectId) params.set('brand', String(projectId));
  params.set('topic', topic);
  if (community) params.set('community', community);
  if (source) params.set(scope ? 'source' : 'fonte', source);
  if (days) params.set('giorni', String(days));
  if (kind) params.set('tipo', kind);
  if (country) params.set('country', country);
  return `/listening?${params}`;
}
