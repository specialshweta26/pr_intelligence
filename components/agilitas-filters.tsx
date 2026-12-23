'use client';

import { useEffect, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { CalendarRange } from 'lucide-react';
import { intelligencePeriods, intelligenceScope } from '@/lib/intelligence-scope';
import { carriedScope, mergeAgilitasParams, agilitasKeys, agilitasPage, agilitasParams, agilitasScopeCookie, readAgilitasScope, usesDefaultPeriod } from '@/lib/agilitas-scope';
import { sourceLabel } from '@/lib/source-label';
import { brandName } from '@/lib/brand-name';
import { geographyChoices } from '@/lib/geography-choices';

const field = 'rounded-lg border border-white/10 bg-[var(--panel-2)] px-2 py-1.5 text-sm text-slate-200';
const pill = (on: boolean) => `whitespace-nowrap rounded-md px-2.5 py-1.5 text-sm transition ${
  on ? 'bg-sky-500/20 font-medium text-sky-200' : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'}`;
const presets = { today: 'Today', yesterday: 'Yesterday', '7d': '7 days', '30d': '30 days', '45d': '45 days', '90d': '90 days' } as const;
const otherPeriods = Object.entries(intelligencePeriods).filter(([key]) => !Object.hasOwn(presets, key));
// These tabs read saved, imported or specialist data that may keep its own dates.
const ownDates = /^\/(?:brief|settings|impostazioni|query|import|mcp|sport|evidenze|verifiche|people|tv|pov)(?:\/|$)/;

export function AgilitasFilters({ brands, currentId, sources }: {
  brands: { id: number; name: string; marketMode: string }[]; currentId: number | null; sources: string[];
}) {
  const pathname = usePathname();
  const params = useSearchParams();
  const router = useRouter();
  const current = params.toString();
  const active = readAgilitasScope(new URLSearchParams(current));
  const scope = active ?? intelligenceScope({});
  const dated = Boolean(active) || usesDefaultPeriod(pathname, new URLSearchParams(current));
  const enabled = brands.length > 0 && agilitasPage(pathname);
  const brand = brands.some(({ id }) => id === scope.brand) ? scope.brand : currentId ?? undefined;
  const [customOpen, setCustomOpen] = useState(false);
  const allBrands = pathname === '/portfolio';
  const inEvidence = pathname.startsWith('/intelligence/evidence');
  // These pages choose or compare markets themselves.
  // Google's searches and the shop's orders have no news market or source to filter by.
  const outside = /^\/(?:search|attribution)(?:\/|$)/.test(pathname);
  const ownMarket = outside || inEvidence || pathname === '/markets' || pathname === '/media/markets' || pathname === '/youtube/geography';
  // Without a choice, a brand with an India rule opens on India and any other brand on every market.
  const mode = allBrands ? 'strict' : brands.find(({ id }) => id === brand)?.marketMode ?? 'all';
  const standard = mode === 'all' ? 'all' : 'in';

  useEffect(() => {
    if (!enabled) return;
    const query = new URLSearchParams(current);
    const stored = document.cookie.split('; ').find((value) => value.startsWith(`${agilitasScopeCookie}=`))?.slice(agilitasScopeCookie.length + 1);
    let previous = '';
    try { previous = stored ? decodeURIComponent(stored) : ''; } catch { /* ignore malformed preferences */ }
    const next = previous ? mergeAgilitasParams(query, new URLSearchParams(previous)) : query;
    const selection = readAgilitasScope(next);
    if (!selection) return;
    if (selection.brand && !brands.some(({ id }) => id === selection.brand)) return;
    const canonical = agilitasParams(selection).toString();
    const saved = agilitasParams(carriedScope(pathname, selection)!).toString();
    document.cookie = `${agilitasScopeCookie}=${encodeURIComponent(saved)};path=/;max-age=31536000;SameSite=Lax`;
    if (selection.brand) document.cookie = `sr_project=${selection.brand};path=/;max-age=31536000;SameSite=Lax`;
    if (!query.has('rs')) {
      const url = new URL(window.location.href);
      for (const [key, value] of new URLSearchParams(canonical)) url.searchParams.set(key, value);
      window.history.replaceState(null, '', url);
    }
  }, [brands, current, enabled, pathname]);

  useEffect(() => {
    if (!enabled || !active) return;
    const carried = agilitasParams(carriedScope(pathname, active)!);
    function follow(event: MouseEvent) {
      const anchor = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
      if (!anchor || anchor.hasAttribute('download') || anchor.getAttribute('href')?.startsWith('#')) return;
      const target = new URL(anchor.href);
      if (target.origin !== location.origin || !agilitasPage(target.pathname) || target.searchParams.has('rs')) return;
      target.search = mergeAgilitasParams(target.searchParams, carried).toString();
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || anchor.target === '_blank') {
        anchor.href = target.href;
        return;
      }
      if (event.button !== 0 || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      router.push(target.pathname + target.search + target.hash);
    }
    document.addEventListener('click', follow, true);
    return () => document.removeEventListener('click', follow, true);
  }, [active, enabled, pathname, router]);

  function change(values: Record<string, string>) {
    const target = new URLSearchParams(current);
    const changingBrand = values.brand !== undefined && Number(values.brand) !== brand;
    const next: Record<string, string> = { brand: String(brand ?? ''), period: scope.period, source: scope.source ?? '', market: changingBrand ? '' : scope.market ?? '', start: scope.start, end: scope.end, ...values };
    const ownTab = pathname === '/media/markets' ? target.get('market') : null;
    for (const key of [...agilitasKeys, 'page', 'pagina', 'point', 'event', 'ids', 'evidenceFrom', 'evidenceTo', 'giorni', 'days', 'coverageDays']) target.delete(key);
    if (changingBrand) for (const key of ['account', 'handle', 'campaign', 'query']) target.delete(key);
    for (const [key, value] of Object.entries(next)) if (value || key === 'source') target.set(key, value);
    if (ownTab) target.set('market', ownTab);
    if (next.period !== 'custom') { target.delete('start'); target.delete('end'); }
    target.set('rs', '1');
    setCustomOpen(false);
    const href = `${pathname}?${target}`;
    // A full load refreshes the layout, whose source list belongs to the selected brand.
    if (changingBrand) window.location.assign(href);
    else router.push(href);
  }

  // The weekly page shows every brand for a week of its own.
  if (!enabled || pathname === '/week') return <div className="flex-1" />;
  const custom = customOpen || scope.period === 'custom';
  return <section aria-label="Filters" className="panel min-w-0 flex-1 px-2 py-1.5">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      {!allBrands && (brands.length <= 6
        ? <nav aria-label="Brand" className="flex flex-wrap gap-0.5">
          {brands.map(({ id, name }) => <button key={id} type="button" aria-pressed={id === brand} onClick={() => change({ brand: String(id), source: '' })}
            className={pill(id === brand)}>{brandName(name)}</button>)}
        </nav>
        : <select aria-label="Brand" className={field} value={brand} onChange={(event) => change({ brand: event.target.value, source: '' })}>
          {brands.map(({ id, name }) => <option key={id} value={id}>{brandName(name)}</option>)}
        </select>)}
      {!allBrands && <span aria-hidden="true" className="hidden h-5 w-px bg-white/10 xl:block" />}
      <div role="group" aria-label="Period" className="flex flex-wrap gap-0.5">
        {Object.entries(presets).map(([value, label]) => <button key={value} type="button" aria-pressed={dated && scope.period === value}
          onClick={() => change({ period: value })} className={pill(dated && scope.period === value)}>{label}</button>)}
        <button type="button" aria-expanded={custom} onClick={() => setCustomOpen((open) => !open)}
          className={`${pill(!Object.hasOwn(presets, scope.period))} inline-flex items-center gap-1.5`}>
          <CalendarRange className="size-3.5" />{Object.hasOwn(presets, scope.period) ? 'More' : intelligencePeriods[scope.period]}
        </button>
      </div>
      {!ownMarket && <select aria-label="Geography" title="The channel choices follow each YouTube channel’s country. Other sources join them when their publisher or language placed them." className={`${field} ml-auto`} value={scope.market ?? standard}
        onChange={(event) => change({ market: event.target.value === standard ? '' : event.target.value })}>
        {Object.entries({ ...geographyChoices, ...(scope.market && !Object.hasOwn(geographyChoices, scope.market) ? { [scope.market]: scope.market.toUpperCase() } : {}) })
          .map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>}
      {!inEvidence && !allBrands && !outside && <select aria-label="Source" className={ownMarket ? `${field} ml-auto` : field} value={scope.source ?? ''} onChange={(event) => change({ source: event.target.value })}>
        <option value="">All sources</option>
        {[...new Set([...sources, ...(scope.source ? [scope.source] : [])])].sort().map((source) => <option value={source} key={source}>{sourceLabel(source)}</option>)}
      </select>}
    </div>
    {custom && <form key={`${scope.start}:${scope.end}`} className="mt-2 flex flex-wrap items-center gap-2 border-t border-white/5 pt-2 text-xs text-slate-400"
      onSubmit={(event) => {
        event.preventDefault();
        const input = new FormData(event.currentTarget);
        change({ period: 'custom', start: String(input.get('start')), end: String(input.get('end')) });
      }}>
      {otherPeriods.filter(([value]) => value !== 'custom').map(([value, label]) => <button key={value} type="button"
        onClick={() => change({ period: value })} className={pill(scope.period === value)}>{label}</button>)}
      <label>From <input name="start" type="date" required max={scope.today} defaultValue={scope.start} className={field} /></label>
      <label>to <input name="end" type="date" required max={scope.today} defaultValue={scope.end} className={field} /></label>
      <button type="submit" className="rounded-lg bg-sky-500 px-3 py-1.5 text-sm font-semibold text-slate-950">Apply dates</button>
    </form>}
    {(scope.invalidRange || ownDates.test(pathname)) && <p className="px-1 pt-1.5 text-xs text-slate-400">
      {scope.invalidRange ? 'Those custom dates were invalid. Showing the last 30 days.' : 'Saved, imported or specialist data on this page may use its own dates.'}
    </p>}
  </section>;
}
