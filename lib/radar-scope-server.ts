import { headers } from 'next/headers';
import { and, eq, gte, lt, sql } from 'drizzle-orm';
import { mentions } from '@/lib/db/schema';
import { radarScopeHeader, readRadarScope, type RadarScope } from '@/lib/radar-scope';

export async function getRadarScope() {
  let request;
  try {
    request = await headers();
  } catch {
    // Scheduled jobs and tests run outside an HTTP request.
    return null;
  }
  const raw = request.get(radarScopeHeader);
  return raw ? readRadarScope(new URLSearchParams(raw)) : null;
}

export function radarMentionWhere(scope: RadarScope | null, window: 'current' | 'comparison' | 'source' = 'current') {
  if (!scope) return undefined;
  return and(
    scope.source ? eq(mentions.source, scope.source) : undefined,
    window === 'source' ? undefined : gte(mentions.publishedAt, new Date(window === 'comparison' ? scope.previousFrom : scope.from)),
    window === 'source' ? undefined : lt(mentions.publishedAt, new Date(scope.to)),
  );
}

export function radarNativeWhere(column: import('drizzle-orm').SQLWrapper, scope: RadarScope | null, source?: string, previous = false) {
  if (!scope) return undefined;
  if (source && scope.source && scope.source !== source) return sql`false`;
  return sql`${column} >= ${previous ? scope.previousFrom : scope.from}::timestamptz
    and ${column} < ${previous ? scope.from : scope.to}::timestamptz`;
}
