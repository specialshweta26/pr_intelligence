import { intelligenceScope, positiveId } from '@/lib/intelligence-scope';

export const agilitasScopeCookie = 'sr_scope';
export const agilitasScopeHeader = 'x-agilitas-scope';
export const agilitasKeys = ['brand', 'period', 'start', 'end', 'source', 'market'] as const;
export type AgilitasScope = ReturnType<typeof intelligenceScope>;

export function readAgilitasScope(params: URLSearchParams) {
  if (!params.has('rs') && !agilitasKeys.some((key) => params.has(key))) return null;
  return intelligenceScope(Object.fromEntries(params));
}

export function agilitasParams(scope: AgilitasScope) {
  const result = new URLSearchParams({ rs: '1', period: scope.period, source: scope.source ?? '' });
  if (scope.brand) result.set('brand', String(scope.brand));
  if (scope.market) result.set('market', scope.market);
  if (scope.period === 'custom') {
    result.set('start', scope.start);
    result.set('end', scope.end);
  }
  return result;
}

export function mergeAgilitasParams(target: URLSearchParams, saved: URLSearchParams) {
  if (target.has('rs')) return target;
  const next = new URLSearchParams(target);
  next.set('rs', '1');
  const changesPeriod = target.has('period');
  for (const key of agilitasKeys) {
    if (!next.has(key) && saved.has(key) && !(changesPeriod && (key === 'start' || key === 'end'))) {
      next.set(key, saved.get(key)!);
    }
  }
  return next;
}

export function agilitasPage(path: string) {
  return !/^\/(?:api|_next|login|share)(?:\/|$)/.test(path) && !/\.[a-z0-9]+$/i.test(path);
}

// Pages that store AI output per date range, or read data with dates of its own.
const keepsOwnDates = /^\/(?:brief|settings|impostazioni|query|import|mcp|sport|evidenze|verifiche|riscontri|people|measures|tv|pov|story|narratives|timeline|stakeholders|messages|podcast|studio|graph|ask|report|week|youtube\/(?:health|setup)|search\/setup|attribution\/setup|planner\/(?:\d+|setup|products|calendar)|insights\/(?:causal|clusters))(?:\/|$)/;
const ownDateKeys = ['giorni', 'days', 'coverageDays', 'ids', 'event'];

/** Until someone picks dates, every data page reads the 30 days its filter bar shows. */
export function usesDefaultPeriod(path: string, params: URLSearchParams) {
  return agilitasPage(path) && !keepsOwnDates.test(path) && !ownDateKeys.some((key) => params.has(key));
}

/**
 * The scope a page hands on to the next one. In the evidence explorer the source and market are part of the
 * drill-down, so following an "Instagram" figure must not leave every other page filtered to Instagram.
 */
export function carriedScope(path: string, scope: AgilitasScope | null) {
  return scope && path.startsWith('/intelligence/evidence') ? { ...scope, source: undefined, market: undefined } : scope;
}

export function agilitasBrand(params: URLSearchParams) {
  return positiveId(params.get('brand') ?? undefined);
}

export function agilitasDayCount(scope: AgilitasScope) {
  return Math.round((Date.parse(scope.to) - Date.parse(scope.from)) / 86_400_000);
}
