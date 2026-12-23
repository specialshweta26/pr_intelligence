import { and, eq } from 'drizzle-orm';
import { getCurrentUser, isAdmin, type User } from '@/lib/auth';
import { getProjects } from '@/lib/data';
import { getDb, getMeta, setMeta } from '@/lib/db';
import { marketingAudit, marketingMembers, marketingSettings, projects } from '@/lib/db/schema';
import { isDemoMode } from '@/lib/session';
import { BRAND_RULES, isCapability, type BrandRules, type Capability } from './workflow';

export type Project = typeof projects.$inferSelect;
export type Settings = { enabled: boolean; dataMode: 'sample' | 'live'; paused: boolean; /** Sending is stopped for every brand. */ allPaused: boolean; rules: BrandRules };
/** Someone acting for one brand, with what they may do there. */
export type Actor = { userId: number; projectId: number; caps: Set<Capability>; via: 'app' | 'mcp' };

const PAUSE_ALL = 'marketing_pause_all';
export const pauseAll = (paused: boolean) => setMeta(PAUSE_ALL, paused);

export async function settingsOf(projectId: number): Promise<Settings> {
  const db = await getDb();
  const [[row], allPaused] = await Promise.all([db.select().from(marketingSettings).where(eq(marketingSettings.projectId, projectId)), getMeta<boolean>(PAUSE_ALL)]);
  return { enabled: row?.enabled ?? false, dataMode: row?.dataMode ?? 'sample', paused: row?.paused ?? false, allPaused: allPaused === true, rules: { ...BRAND_RULES, ...row?.rules } };
}

export async function saveSettings(projectId: number, userId: number, change: Partial<Pick<Settings, 'enabled' | 'dataMode' | 'paused' | 'rules'>>) {
  const set = { ...change, updatedBy: userId, updatedAt: new Date() };
  await (await getDb()).insert(marketingSettings).values({ projectId, ...set }).onConflictDoUpdate({ target: marketingSettings.projectId, set });
}

/**
 * What a person may do for a brand. The owner and admins plan, write and set the rules. Signing off is never given
 * by default, not even to them: someone has to be named for it.
 */
export async function capabilitiesOf(user: User, project: Project): Promise<Set<Capability>> {
  const [row] = await (await getDb()).select().from(marketingMembers).where(and(eq(marketingMembers.projectId, project.id), eq(marketingMembers.userId, user.id)));
  return new Set<Capability>([...(row?.capabilities ?? []).filter(isCapability), ...isAdmin(user) || project.ownerId === user.id ? ['analyst', 'creator', 'administrator'] as const : []]);
}

/** The signed-in person in a brand they may open, or null. */
export async function workspaceOf(projectId: number) {
  const user = await getCurrentUser();
  if (!user || isDemoMode() || !Number.isInteger(projectId)) return null;
  const project = (await getProjects()).find(({ id }) => id === projectId);
  if (!project) return null;
  const [settings, caps] = await Promise.all([settingsOf(project.id), capabilitiesOf(user, project)]);
  return { user, project, settings, actor: { userId: user.id, projectId: project.id, caps, via: 'app' } satisfies Actor as Actor };
}

export async function audit(actor: Pick<Actor, 'userId' | 'projectId' | 'via'>, planId: number | null, action: string, detail = '', db?: Pick<Awaited<ReturnType<typeof getDb>>, 'insert'>) {
  await (db ?? await getDb()).insert(marketingAudit).values({ projectId: actor.projectId, planId, userId: actor.userId, via: actor.via, action, detail: detail.slice(0, 500) });
}
