import { cookies } from 'next/headers';
import { getCurrentUser, isAdmin, type User } from '@/lib/auth';
import { getProjects } from '@/lib/data';
import { ownedInstagramConnection } from '@/lib/owned-instagram';
import { getAgilitasScope } from '@/lib/agilitas-scope-server';
import { defaultMarket, isHomeHandle } from '@/lib/markets';
import { intelligenceScope, type IntelligenceParams, type IntelligenceScope } from '@/lib/intelligence-scope';

type Project = Awaited<ReturnType<typeof getProjects>>[number];

/** The page parameters with the shared Agilitas Brand Intelligence filters applied on top. */
export async function requestScope(params: IntelligenceParams) {
  const globalScope = await getAgilitasScope();
  return intelligenceScope(globalScope ? {
    ...params, brand: globalScope.brand?.toString(), period: globalScope.period,
    start: globalScope.start, end: globalScope.end, source: globalScope.source, market: globalScope.market,
  } : params);
}

/** Scope one brand for the intelligence queries. Audience data stays limited to its owner and admins. */
export async function brandContext(project: Project, scope: IntelligenceScope, user: User) {
  return scopedContext(project, scope, isAdmin(user) || project.ownerId === user.id);
}

/** The same scope for callers that have already checked who is asking, such as the MCP server with its admin token. */
export async function scopedContext(project: Project, scope: IntelligenceScope, mayReadAudience: boolean) {
  const connection = mayReadAudience ? await ownedInstagramConnection(project, scope.account) : null;
  return {
    project, scope: { ...scope, brand: project.id, market: scope.market ?? defaultMarket(project.marketMode) },
    instagramAccounts: scope.account ? (connection?.accountId ? [connection.accountId] : []) : connection?.accounts.map(({ accountId }) => accountId) ?? [],
    accounts: connection?.accounts ?? [],
    homeAccounts: connection?.accounts.filter(({ username }) => isHomeHandle(username)).map(({ accountId }) => accountId) ?? [],
  };
}

export async function resolveIntelligenceContext(params: IntelligenceParams) {
  const scope = await requestScope(params);
  const [available, jar, user] = await Promise.all([getProjects(), cookies(), getCurrentUser()]);
  const selected = scope.brand ?? Number(jar.get('sr_project')?.value);
  const project = available.find(({ id }) => id === selected) ?? (scope.brand ? undefined : available[0]);
  if (!project || !user) return null;
  return { ...await brandContext(project, scope, user), brands: available.map(({ id, name }) => ({ id, name })) };
}
