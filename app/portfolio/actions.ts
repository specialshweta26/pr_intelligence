'use server';

import { revalidatePath } from 'next/cache';
import { getCurrentUser, isAdmin } from '@/lib/auth';
import { getProjects } from '@/lib/data';
import { setMeta } from '@/lib/db';
import { portfolioHiddenKey, portfolioProjects } from '@/lib/portfolio';

/** Choose which projects count as brands. The choice applies to everyone, so it needs an admin. */
export async function setPortfolioBrand(form: FormData) {
  const user = await getCurrentUser();
  if (!isAdmin(user) || process.env.DEMO_MODE === '1') return;
  const id = Number(form.get('projectId'));
  if (!(await getProjects()).some((project) => project.id === id)) return;
  const hidden = new Set((await portfolioProjects()).hidden.map((project) => project.id));
  if (form.get('show') === '1') hidden.delete(id); else hidden.add(id);
  await setMeta(portfolioHiddenKey, [...hidden]);
  revalidatePath('/portfolio');
}
