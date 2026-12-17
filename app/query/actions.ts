'use server';

import { eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { getDb } from '@/lib/db';
import { projects } from '@/lib/db/schema';
import { getCurrentUser, isAdmin } from '@/lib/auth';
import { buildPlan, probePlan, retagMentions, savePlan, type BuildResult, type PlanProbe } from '@/lib/query-builder';
import { planFromRules, validatePlan, type QueryPlan } from '@/lib/query-plan';

// Le azioni della pagina Query. Tutte controllano che l'utente possa
// modificare il progetto: il piano decide che cosa Agilitas Brand Intelligence raccoglie.

async function editable(projectId: number) {
  const user = await getCurrentUser();
  if (!user) return null;
  const db = await getDb();
  const [p] = await db.select().from(projects).where(eq(projects.id, projectId));
  if (!p) return null;
  if (!isAdmin(user) && p.ownerId !== user.id) return null;
  return p;
}

/** Dalla richiesta scritta alla proposta di piano (AI, o regole se l'AI manca). */
export async function buildPlanAction(projectId: number, brief: string): Promise<BuildResult | { error: string }> {
  const p = await editable(projectId);
  if (!p) return { error: 'You do not have permission to edit this project.' };
  if (brief.trim().length < 8) return { error: 'Enter a short description of what you want to monitor.' };
  try {
    return await buildPlan(brief, { name: p.name, languages: p.languages, countries: p.countries ?? [] });
  } catch {
    return { plan: planFromRules(brief), warnings: [`The AI draft failed. Review the starter plan before saving.`] };
  }
}

/** La prova sul campo di un piano non ancora salvato. */
export async function probePlanAction(projectId: number, plan: QueryPlan): Promise<PlanProbe | { error: string }> {
  const p = await editable(projectId);
  if (!p) return { error: 'You do not have permission to edit this project.' };
  try {
    return await probePlan(validatePlan(plan).plan, { name: p.name, languages: p.languages, countries: p.countries ?? [] });
  } catch (e) {
    return { error: `Could not test the query. ${(e as Error).message}` };
  }
}

/**
 * Save the plan and update the archived counts before refreshing Agilitas Brand Intelligence.
 */
export async function savePlanAction(projectId: number, plan: QueryPlan): Promise<{ ok: true; warnings: string[]; plan: QueryPlan } | { error: string }> {
  const p = await editable(projectId);
  if (!p) return { error: 'You do not have permission to edit this project.' };
  if (p.mode === 'upload') return { error: 'File import projects do not use listening queries.' };
  if (process.env.DEMO_MODE === '1') return { error: 'Public demo: saving is off. Self-host Agilitas Brand Intelligence to activate your own queries.' };
  try {
    const saved = await savePlan(projectId, plan);
    await retagMentions(projectId, saved.plan, 90).catch((error) => {
      console.error('[query] Could not update archived query counts:', error);
      saved.warnings.push('The plan is saved. Archived counts on this page could not be updated.');
    });
    revalidatePath('/', 'layout');
    return { ok: true, warnings: saved.warnings, plan: saved.plan };
  } catch (e) {
    return { error: (e as Error).message };
  }
}
