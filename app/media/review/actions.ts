'use server';

import { revalidatePath } from 'next/cache';
import { getCurrentUser } from '@/lib/auth';
import { coverageClassification, coverageDecisions, coverageProminence } from '@/lib/coverage-decision';
import { saveArticleReview } from '@/lib/coverage-review';
import { getCurrentProject } from '@/lib/data';
import { positiveId } from '@/lib/media-relations';
import { isDemoMode } from '@/lib/session';

type Result = { ok: boolean; msg: string };

function selection<T extends string>(form: FormData, name: string, choices: Record<T, string>): T | null {
  const value = form.get(name);
  return typeof value === 'string' && Object.hasOwn(choices, value) ? value as T : null;
}

export async function saveCoverageReview(_previous: Result | null, form: FormData): Promise<Result> {
  const [project, user] = await Promise.all([getCurrentProject(), getCurrentUser()]);
  const mentionId = positiveId(form.get('mentionId'));
  const decision = selection(form, 'decision', coverageDecisions);
  if (isDemoMode() || !project || !user || project.id !== positiveId(form.get('projectId')) || !mentionId || !decision) {
    return { ok: false, msg: 'Reopen the article in the active project and try again.' };
  }
  const saved = await saveArticleReview(project.id, {
    mentionId, decision, prominence: selection(form, 'prominence', coverageProminence),
    classification: selection(form, 'classification', coverageClassification),
    priority: decision !== 'excluded' && form.get('priority') === 'on' ? 1 : 0,
    notes: String(form.get('notes') ?? '').trim().slice(0, 400) || null, reviewedBy: user.id,
  });
  if (!saved) return { ok: false, msg: 'The article is unavailable in this project.' };
  revalidatePath('/media', 'layout');
  revalidatePath('/listening');
  revalidatePath('/brief');
  return { ok: true, msg: 'Review saved.' };
}
