'use server';

import { and, eq, isNotNull } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { getCurrentUser, isAdmin } from '@/lib/auth';
import { getProjects } from '@/lib/data';
import { getDb } from '@/lib/db';
import { timelineEvents } from '@/lib/db/schema';
import { eventKinds } from '@/lib/event-kinds';
import { positiveId } from '@/lib/media-relations';
import { isDemoMode } from '@/lib/session';

type Result = { ok: boolean; msg: string };

async function context(form: FormData) {
  if (isDemoMode()) return null;
  const [user, projects] = await Promise.all([getCurrentUser(), getProjects()]);
  const project = projects.find(({ id }) => id === positiveId(form.get('projectId')));
  return user && project && (isAdmin(user) || project.ownerId === user.id) ? { user, project } : null;
}

const validDay = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(day)) && new Date(day).toISOString().startsWith(day);

export async function addTimelineEvent(_previous: Result | null, form: FormData): Promise<Result> {
  const ctx = await context(form);
  if (!ctx) return { ok: false, msg: 'Only an admin or the project owner can add events.' };
  const text = (name: string, limit: number) => String(form.get(name) ?? '').trim().slice(0, limit);
  const day = text('date', 10);
  const title = text('title', 200);
  const kind = text('kind', 20);
  if (!validDay(day)) return { ok: false, msg: 'Enter a valid date.' };
  if (!title || !Object.hasOwn(eventKinds, kind)) return { ok: false, msg: 'Add a title and choose a type.' };
  const db = await getDb();
  await db.insert(timelineEvents).values({ projectId: ctx.project.id, eventDate: day, title, kind,
    description: text('description', 400) || null, importance: 2, createdBy: ctx.user.id });
  revalidatePath('/', 'layout');
  return { ok: true, msg: `Added for ${day}. It shows when that date is in the selected period.` };
}

/** Only events added by the team can be removed here. Extracted ones stay as a record of the news. */
export async function deleteTimelineEvent(form: FormData) {
  const ctx = await context(form);
  const id = positiveId(form.get('id'));
  if (!ctx || !id) return;
  const db = await getDb();
  await db.delete(timelineEvents).where(and(eq(timelineEvents.id, id), eq(timelineEvents.projectId, ctx.project.id), isNotNull(timelineEvents.kind)));
  revalidatePath('/', 'layout');
}
