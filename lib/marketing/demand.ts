import { eq } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { projects } from '@/lib/db/schema';
import { scopedContext } from '@/lib/intelligence-context';
import { baselines, namedCounts } from '@/lib/intelligence-query';
import { intelligenceScope } from '@/lib/intelligence-scope';
import { shiftDay } from '@/lib/search-console/collect';
import { addCompared, propertyOf, queryRows, split, windowOf, type Compared, type QueryRow, type Window } from '@/lib/search-console/report';
import type { Talk } from './products';

// What people say about a product and what they search for. Both go by the product's name, so all its colours share the figures.

const days = (now: Date) => { const end = new Date(now.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10); return { start: shiftDay(end, -27), end }; };
/** The posts behind a count, in the evidence explorer. The parameters are those the count itself is made with. */
export const talkParams = (projectId: number, now: Date) => ({ rs: '1', brand: String(projectId), period: 'custom', ...days(now), market: 'all', source: '' });

const known = new Map<string, { at: number; work: Promise<Map<string, Talk>> }>();
/** Mentions of each product by its full name, in the last 28 days. Short names match too much, so they are skipped. Kept for five minutes. */
export function talkOf(projectId: number, names: string[], now: Date): Promise<Map<string, Talk>> {
  const asked = [...new Set(names)].filter((name) => name.length >= 8 && /\s/.test(name)).toSorted();
  if (!asked.length) return Promise.resolve(new Map());
  const id = `${projectId}:${days(now).end}:${asked.join('|')}`;
  const last = known.get(id);
  if (last && Date.now() - last.at < 5 * 60_000) return last.work;
  const work = count(projectId, asked, now);
  known.delete(id); known.set(id, { at: Date.now(), work });
  work.catch(() => known.delete(id));
  if (known.size > 20) known.delete(known.keys().next().value!);
  return work;
}

async function count(projectId: number, names: string[], now: Date) {
  const [project] = await (await getDb()).select().from(projects).where(eq(projects.id, projectId));
  if (!project) return new Map<string, Talk>();
  const context = await scopedContext(project, intelligenceScope(talkParams(projectId, now), now), true);
  const [rows, { base, video }] = await Promise.all([namedCounts({ ...context, withoutDirectMessages: true }, names), baselines(context)]);
  // A rise means something only when the 28 days before were collected as well.
  const compared = base && video;
  return new Map(names.map((name) => {
    const own = rows.filter((row) => row.name === name);
    return [name, { now: own.reduce((all, row) => all + row.now, 0), before: compared ? own.reduce((all, row) => all + row.before, 0) : null,
      by: own.filter((row) => row.now).map(({ kind, platform, now }) => ({ kind, platform, count: now })).toSorted((a, b) => b.count - a.count) }];
  }));
}

export const slug = (name: string) => name.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const partOf = (url: string, kind: string) => { try { return new URL(url).pathname.match(new RegExp(`/${kind}/([^/]+)/?$`))?.[1].toLowerCase() ?? null; } catch { return null; } };

export type Page = Compared & { url: string };
export type Found = { products: Page[]; collections: Page[]; searches: Compared & { count: number } };
/**
 * The pages and searches of each name. A product page belongs to the longest name its address begins with. A collection belongs to a name when it is
 * called the same, or after its line: “seam-xviii” for “Seam XVIII Signature”.
 */
export function matchSearch(names: string[], pages: (Compared & { key: string })[], queries: Pick<QueryRow, 'query' | 'now' | 'before'>[]): Map<string, Found> {
  const slugs = [...new Set(names)].map((name) => [name, slug(name)] as const).filter(([, own]) => own.includes('-')).toSorted((a, b) => b[1].length - a[1].length);
  const products = new Map<string, Page[]>();
  const collections = new Map<string, Page[]>();
  for (const { key, now, before } of pages) {
    const product = partOf(key, 'products');
    const owner = product && slugs.find(([, own]) => product === own || product.startsWith(`${own}-`))?.[0];
    if (owner) products.set(owner, [...products.get(owner) ?? [], { url: key, now, before }]);
    const collection = partOf(key, 'collections')?.replace(/^(?:wo)?mens?-|-(?:wo)?mens?$/g, '');
    if (collection?.includes('-')) for (const [name, own] of slugs) if (own === collection || own.startsWith(`${collection}-`)) collections.set(name, [...collections.get(name) ?? [], { url: key, now, before }]);
  }
  return new Map(slugs.map(([name]) => {
    const searches = queries.filter(({ query, now }) => now.impressions > 0 && query.toLowerCase().includes(name.toLowerCase()));
    return [name, { products: products.get(name) ?? [], collections: collections.get(name) ?? [], searches: { ...addCompared(searches), count: searches.length } }];
  }));
}

/** Google Search figures of the last 28 complete days, or null when Search Console is not connected or read. */
export async function searchOf(projectId: number, names: string[]): Promise<{ window: Window; found: Map<string, Found> } | null> {
  const property = await propertyOf(projectId);
  if (!property?.finalDay) return null;
  const window = windowOf(property, { start: shiftDay(property.finalDay, -27), end: property.finalDay });
  if (!window) return null;
  const [pages, queries] = await Promise.all([split(projectId, 'page', window), queryRows(projectId, window)]);
  return { window, found: matchSearch(names, pages, queries) };
}
