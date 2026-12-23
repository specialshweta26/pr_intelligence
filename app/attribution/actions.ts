'use server';

import { revalidatePath } from 'next/cache';
import type { Result } from '@/app/youtube/actions';
import { AttributionError, connectKey, disconnectBrand } from '@/lib/attribution';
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
    const projects = (await getProjects()).map(({ id, name }) => ({ id, name: brandName(name) }));
    const { connected, missing } = await connectKey(project.id, key, projects, { several: form.get('several') === 'on' });
    revalidatePath('/attribution', 'layout');
    const reads = connected.map(({ id, stores }) => `${projects.find((brand) => brand.id === id)?.name} reads ${stores.join(', ')}.`);
    if (!connected.some(({ id }) => id === project.id)) reads.push(`${brandName(project.name)} is not connected: the key has no store for it.`);
    if (missing.length) reads.push(`Not used: ${missing.join(', ')}.`);
    return { ok: true, msg: `Key saved, encrypted. ${reads.join(' ')}` };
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
