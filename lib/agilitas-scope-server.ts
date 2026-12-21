import { AsyncLocalStorage } from 'node:async_hooks';
import { headers } from 'next/headers';
import { and, eq, gte, lt, sql } from 'drizzle-orm';
import { mentions } from '@/lib/db/schema';
import { homeMarket, placedWhere } from '@/lib/markets';
import { agilitasScopeHeader, readAgilitasScope, type AgilitasScope } from '@/lib/agilitas-scope';

const givenScope = new AsyncLocalStorage<AgilitasScope>();
/** Run a report with filters that do not come from the page address. The MCP server has no page, so it passes them here. */
export const withAgilitasScope = <T>(scope: AgilitasScope, run: () => Promise<T>) => givenScope.run(scope, run);

export async function getAgilitasScope() {
  const given = givenScope.getStore();
  if (given) return given;
  let request;
  try {
    request = await headers();
  } catch {
    // Scheduled jobs and tests run outside an HTTP request.
    return null;
  }
  const raw = request.get(agilitasScopeHeader);
  return raw ? readAgilitasScope(new URLSearchParams(raw)) : null;
}

export function agilitasMentionWhere(scope: AgilitasScope | null, window: 'current' | 'comparison' | 'source' = 'current') {
  if (!scope) return undefined;
  // Without a choice each brand opens on its own market, as the filter bar shows. The brand's mode is read in the query.
  const mode = sql`(select market_mode from projects where projects.id = ${mentions.projectId})`;
  const choice = scope.market ?? homeMarket;
  const inMarket = choice === 'all' ? undefined
    : sql`(${scope.market ? undefined : sql`${mode} = 'all' or`} case when ${mode} = 'home' then ${placedWhere('home', choice)} else ${placedWhere('all', choice)} end)`;
  return and(
    inMarket,
    scope.source ? eq(mentions.source, scope.source) : undefined,
    window === 'source' ? undefined : gte(mentions.publishedAt, new Date(window === 'comparison' ? scope.previousFrom : scope.from)),
    window === 'source' ? undefined : lt(mentions.publishedAt, new Date(scope.to)),
  );
}

export function agilitasNativeWhere(column: import('drizzle-orm').SQLWrapper, scope: AgilitasScope | null, source?: string, previous = false) {
  if (!scope) return undefined;
  if (source && scope.source && scope.source !== source) return sql`false`;
  return sql`${column} >= ${previous ? scope.previousFrom : scope.from}::timestamptz
    and ${column} < ${previous ? scope.from : scope.to}::timestamptz`;
}
