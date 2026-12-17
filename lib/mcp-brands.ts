import { asc } from 'drizzle-orm';
import { z } from 'zod';
import { brandName } from '@/lib/brand-name';
import { getDb, getMeta } from '@/lib/db';
import { projects } from '@/lib/db/schema';
import { isHiddenBrand, portfolioHiddenKey } from '@/lib/portfolio';

type Project = typeof projects.$inferSelect;

export const brandInput = {
  brand: z.string().max(200).optional().describe('Brand name, e.g. "Hoka" or "one8". Use this or project_id'),
  project_id: z.number().int().optional().describe('Project id from agilitas_projects'),
};

/** Every project, with those left out of All brands marked. An MCP call has no signed-in user: the token stands for an admin. */
export async function listBrands() {
  const db = await getDb();
  const [rows, hidden] = await Promise.all([db.select().from(projects).orderBy(asc(projects.id)), getMeta<number[]>(portfolioHiddenKey)]);
  return rows.map((project) => ({ project, hidden: isHiddenBrand(project, hidden) }));
}

const fold = (value: string) => value.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** The brand a question names. An unclear name returns the choices, because an answer about the wrong brand looks right. */
export function matchBrand(brands: { project: Project; hidden: boolean }[], { brand, project_id }: { brand?: string; project_id?: number }): { project: Project } | { error: string } {
  const choices = brands.map(({ project }) => `${brandName(project.name)} (${project.id})`).join(', ');
  if (!brands.length) return { error: 'No brand has been set up yet.' };
  if (project_id !== undefined) {
    const found = brands.find(({ project }) => project.id === project_id);
    return found ? { project: found.project } : { error: `No project has id ${project_id}. Brands: ${choices}.` };
  }
  const wanted = fold(brand ?? '');
  if (wanted) {
    const names = brands.map(({ project }) => ({ project, names: [project.name, brandName(project.name), String(project.id)].map(fold) }));
    const exact = names.filter((entry) => entry.names.includes(wanted));
    const matches = exact.length ? exact : names.filter((entry) => entry.names.some((name) => name.includes(wanted)));
    return matches.length === 1 ? { project: matches[0].project }
      : { error: `${matches.length ? `"${brand}" matches more than one brand` : `No brand is called "${brand}"`}. Brands: ${choices}.` };
  }
  const shown = brands.filter(({ hidden }) => !hidden);
  return shown.length === 1 ? { project: shown[0].project } : { error: `Say which brand. Brands: ${choices}.` };
}

export const findBrand = async (input: { brand?: string; project_id?: number }) => matchBrand(await listBrands(), input);
