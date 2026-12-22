'use server';

import { revalidatePath } from 'next/cache';
import type { Result } from '@/app/youtube/actions';
import { AttributionError, connectBrand, disconnectBrand } from '@/lib/attribution';
import { brandName } from '@/lib/brand-name';
import { getProjects } from '@/lib/data';
import { adminUser } from '@/lib/youtube/access';

async function brandOf(form: FormData) {
  if (!await adminUser()) return null;
  return (await getProjects()).find(({ id }) => id === Number(form.get('projectId'))) ?? null;
}

export async function saveKey(_prev: Result, form: FormData): Promise<Result> {
  const project = await brandOf(form);
  if (!project) return { ok: false, msg: 'Admins only.' };
  const key = String(form.get('key') ?? '').trim().replace(/^Bearer\s+/i, '');
  if (!/^[\x21-\x7e]{8,4000}$/.test(key)) return { ok: false, msg: 'Paste the whole key, without spaces.' };
  try {
    const stores = await connectBrand(project.id, key, { several: form.get('several') === 'on' });
    revalidatePath('/attribution', 'layout');
    return { ok: true, msg: `Key saved, encrypted. ${brandName(project.name)} reads ${stores.join(', ')}.` };
  } catch (error) {
    return { ok: false, msg: `Not saved. ${error instanceof AttributionError ? error.message : 'Try again.'}` };
  }
}

export async function removeKey(_prev: Result, form: FormData): Promise<Result> {
  const project = await brandOf(form);
  if (!project) return { ok: false, msg: 'Admins only.' };
  await disconnectBrand(project.id);
  revalidatePath('/attribution', 'layout');
  return { ok: true, msg: 'Key removed.' };
}
