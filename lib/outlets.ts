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

type Entry = { name: string; tier: number | null; category: string | null; audience: number | null; audienceSource: string | null };

/** Read one form row. An audience figure must say where it came from, so nobody has to guess later. */
export function outletEntry(raw: { name: string; tier: string; category: string; audience: string; audienceSource: string }): Entry | { error: string } {
  const name = raw.name.trim().slice(0, 200);
  const digits = raw.audience.replace(/[,\s]/g, '');
  const tier = raw.tier ? Number(raw.tier) : null;
  if (!name || tier !== null && !Object.hasOwn(outletTiers, tier)) return { error: 'Choose a listed tier.' };
  if (digits && (!/^\d{1,10}$/.test(digits) || Number(digits) > 2_000_000_000)) return { error: `${name}: enter the audience as a whole number.` };
  const audienceSource = raw.audienceSource.trim().slice(0, 200) || null;
  if (digits && !audienceSource) return { error: `${name}: add the source of the audience figure.` };
  return { name, tier, category: outletCategories.find((option) => option === raw.category) ?? null,
    audience: digits ? Number(digits) : null, audienceSource: digits ? audienceSource : null };
}

/** Read a figure as measurement sites print it: “88.5M”, “726.1K” or “7,26,100”. */
export function readVisits(text: string): number | null {
  const match = /^(\d+(?:\.\d+)?)([kmb]?)$/i.exec(text.replace(/[,\s]/g, ''));
  if (!match) return null;
  const value = Math.round(Number(match[1]) * { '': 1, k: 1e3, m: 1e6, b: 1e9 }[match[2].toLowerCase() as '' | 'k' | 'm' | 'b']);
  return value > 0 && value <= 2_000_000_000 ? value : null;
}
