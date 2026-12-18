import { fold } from '@/lib/query-plan';

/** The site an address belongs to, without “www.”. Empty for anything that is not a web address. */
export function hostname(raw: string | null) {
  if (!raw) return '';
  try {
    const url = new URL(raw);
    return (url.protocol === 'https:' || url.protocol === 'http:') ? url.hostname.replace(/^www\./i, '').toLowerCase() : '';
  } catch {
    return '';
  }
}

/** A website as typed in a form: “https://www.livemint.com/news” becomes “livemint.com”. Null when it is not a site name. */
export function readDomain(text: string) {
  const trimmed = text.trim().toLowerCase();
  if (!trimmed) return null;
  const host = hostname(/^https?:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`);
  return /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host) && host.length <= 120 ? host : null;
}

type Listed = { key: string; name: string; domain: string | null };

/**
 * Finds the listed outlet an article belongs to: by its address first, so “mint” and “Livemint” are one outlet,
 * then by its publication name. An address on a subdomain, such as sports.ndtv.com, belongs to ndtv.com unless
 * the subdomain is listed itself.
 */
export function outletMatcher<T extends Listed>(listed: T[]) {
  const byDomain = new Map(listed.flatMap((outlet) => outlet.domain ? [[outlet.domain, outlet] as const] : []));
  const byKey = new Map(listed.map((outlet) => [outlet.key, outlet]));
  return (url: string | null, name: string): T | null => {
    for (let host = hostname(url); host.includes('.'); host = host.slice(host.indexOf('.') + 1)) {
      const outlet = byDomain.get(host);
      if (outlet) return outlet;
    }
    return byKey.get(fold(name)) ?? null;
  };
}
