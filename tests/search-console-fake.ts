import { generateKeyPairSync } from 'node:crypto';
import { shiftDay } from '../lib/search-console/collect';

/** A made-up site and a stand-in for Google that answers for it. Nothing here is a real figure. */
export const account = 'reader@example-project.iam.gserviceaccount.com';
export const property = 'sc-domain:example.com';
export const keyFile = () => JSON.stringify({ type: 'service_account', client_email: account, private_key: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }) });

type Search = { query: string; impressions: (day: string) => number; rate: number; position: number; pages?: string[] };
export type Fake = { first: string; last: string; incomplete: string; searches: Search[]; native?: boolean; limitAfter?: number; asked: { dimensions: string[]; startDate: string; endDate: string }[] };

export function fakeGoogle(site: Fake): typeof fetch {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  return (async (url: string | URL | Request, init?: RequestInit) => {
    const address = String(url);
    if (address === 'https://oauth2.googleapis.com/token') return json({ access_token: 'test', expires_in: 3600 });
    if (address.endsWith('/sites')) return json({ siteEntry: [{ siteUrl: property, permissionLevel: 'siteRestrictedUser' }, { siteUrl: 'https://no.example/', permissionLevel: 'siteUnverifiedUser' }] });
    const ask = JSON.parse(String(init?.body)) as { startDate: string; endDate: string; dimensions: string[]; rowLimit: number; startRow: number; dimensionFilterGroups?: { filters: { expression: string }[] }[] };
    site.asked.push(ask);
    if (site.limitAfter !== undefined && site.asked.length > site.limitAfter) return json({ error: { message: 'Too much load.', errors: [{ reason: 'quotaExceeded' }] } }, 429);
    const branded = ask.dimensionFilterGroups?.[0].filters[0].expression;
    if (branded && !site.native) return json({ error: { message: 'Not supported for this site.' } }, 400);
    const groups = new Map<string, { keys: string[]; clicks: number; impressions: number; place: number }>();
    for (let day = ask.startDate > site.first ? ask.startDate : site.first; day <= ask.endDate && day <= site.last; day = shiftDay(day, 1)) for (const search of site.searches) {
      if (branded && (branded === 'BRANDED') !== search.query.includes('acme')) continue;
      const pages = ask.dimensions.includes('page') ? search.pages ?? ['https://example.com/'] : [''];
      for (const page of pages) for (const [device, part] of ask.dimensions.includes('device') ? [['MOBILE', 0.75], ['DESKTOP', 0.25]] as const : [['', 1]] as const) {
        const keys = ask.dimensions.map((name) => ({ date: day, query: search.query, page, device, country: 'ind' })[name]!);
        const impressions = search.impressions(day) * part;
        if (!impressions) continue;
        const row = groups.get(keys.join('\n')) ?? { keys, clicks: 0, impressions: 0, place: 0 };
        groups.set(keys.join('\n'), { keys, clicks: row.clicks + impressions * search.rate, impressions: row.impressions + impressions, place: row.place + impressions * search.position });
      }
    }
    const rows = [...groups.values()].map(({ place, ...row }) => ({ ...row, ctr: row.clicks / row.impressions, position: place / row.impressions }));
    return json({ rows: rows.slice(ask.startRow, ask.startRow + ask.rowLimit), metadata: ask.dimensions.includes('date') && ask.endDate >= site.incomplete ? { first_incomplete_date: site.incomplete } : {} });
  }) as typeof fetch;
}
