'use server';

import { and, eq, inArray, or } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { getCurrentUser, isAdmin } from '@/lib/auth';
import { getProjects } from '@/lib/data';
import { getDb } from '@/lib/db';
import { mentions } from '@/lib/db/schema';
import { isDemoMode } from '@/lib/session';

/** Say which market an item belongs to. An empty choice returns it to Agilitas Brand Intelligence's own rules. */
export async function correctMarket(formData: FormData) {
  const id = Number(formData.get('mention'));
  const choice = String(formData.get('market') ?? '');
  if (!Number.isSafeInteger(id) || !['in', 'other', ''].includes(choice) || isDemoMode()) return;
  const [user, available] = await Promise.all([getCurrentUser(), getProjects()]);
  if (!user) return;
  const editable = available.filter((project) => isAdmin(user) || project.ownerId === user.id).map((project) => project.id);
  if (!editable.length) return;
  const db = await getDb();
  const [item] = await db.select({ projectId: mentions.projectId, url: mentions.url }).from(mentions)
    .where(and(eq(mentions.id, id), inArray(mentions.projectId, editable)));
  if (!item) return;
  // Copies of one article from several sources move together.
  await db.update(mentions).set({ marketOverride: choice || null })
    .where(and(eq(mentions.projectId, item.projectId), or(eq(mentions.id, id), item.url ? eq(mentions.url, item.url) : undefined)));
  revalidatePath('/', 'layout');
}
