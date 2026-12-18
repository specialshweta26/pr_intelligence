import { asc } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { outlets } from '@/lib/db/schema';
import { outletCategories, outletTiers } from '@/lib/outlet-options';

export type Outlet = typeof outlets.$inferSelect;

/** The outlet list is shared by every brand, so a publication has one tier across the company. */
export async function outletList(): Promise<Outlet[]> {
  const db = await getDb();
  return db.select().from(outlets).orderBy(asc(outlets.name));
}

type Entry = { name: string; tier: number | null; category: string | null; audience: number | null; audienceSource: string | null;
  pagesPerVisit: number | null; indiaShare: number | null; articlesPerMonth: number | null; articlesSource: string | null };
type Raw = { name: string; tier: string; category: string; audience: string; audienceSource: string; pagesPerVisit?: string; indiaShare?: string; articlesPerMonth?: string; articlesSource?: string };

/** Read one form row. An audience figure must say where it came from, so nobody has to guess later. */
export function outletEntry(raw: Raw): Entry | { error: string } {
  const name = raw.name.trim().slice(0, 200);
  const digits = raw.audience.replace(/[,\s]/g, '');
  const tier = raw.tier ? Number(raw.tier) : null;
  if (!name || tier !== null && !Object.hasOwn(outletTiers, tier)) return { error: 'Choose a listed tier.' };
  if (digits && (!/^\d{1,10}$/.test(digits) || Number(digits) > 2_000_000_000)) return { error: `${name}: enter the audience as a whole number.` };
  const audienceSource = raw.audienceSource.trim().slice(0, 200) || null;
  if (digits && !audienceSource) return { error: `${name}: add the source of the audience figure.` };
  const decimal = (text = '') => text.trim() ? Number(text.replace(/[,%\s]/g, '')) : null;
  const pagesPerVisit = decimal(raw.pagesPerVisit);
  if (pagesPerVisit !== null && !(pagesPerVisit >= 1 && pagesPerVisit <= 50)) return { error: `${name}: pages per visit must be a number from 1 to 50, such as 2.03.` };
  const indiaShare = decimal(raw.indiaShare);
  if (indiaShare !== null && !(indiaShare > 0 && indiaShare <= 100)) return { error: `${name}: the India share must be a percentage above 0 and up to 100.` };
  const articles = raw.articlesPerMonth?.trim() ? readVisits(raw.articlesPerMonth) : null;
  if (raw.articlesPerMonth?.trim() && (articles === null || articles > 10_000_000)) return { error: `${name}: enter the articles a month as a whole number, such as 12,000 or 12K.` };
  const articlesSource = raw.articlesSource?.trim().slice(0, 200) || null;
  if (articles && !articlesSource) return { error: `${name}: add where the number of articles comes from.` };
  return { name, tier, category: outletCategories.find((option) => option === raw.category) ?? null,
    audience: digits ? Number(digits) : null, audienceSource: digits ? audienceSource : null,
    pagesPerVisit: pagesPerVisit === null ? null : Math.round(pagesPerVisit * 100) / 100, indiaShare: indiaShare === null ? null : Math.round(indiaShare * 10) / 10,
    articlesPerMonth: articles, articlesSource: articles ? articlesSource : null };
}

/** Read a figure as measurement sites print it: “88.5M”, “726.1K” or “7,26,100”. */
export function readVisits(text: string): number | null {
  const match = /^(\d+(?:\.\d+)?)([kmb]?)$/i.exec(text.replace(/[,\s]/g, ''));
  if (!match) return null;
  const value = Math.round(Number(match[1]) * { '': 1, k: 1e3, m: 1e6, b: 1e9 }[match[2].toLowerCase() as '' | 'k' | 'm' | 'b']);
  return value > 0 && value <= 2_000_000_000 ? value : null;
}
