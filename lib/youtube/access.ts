import { getCurrentUser, isAdmin } from '@/lib/auth';
import { getProjects } from '@/lib/data';
import { getDb } from '@/lib/db';
import { youtubeAuditLogs } from '@/lib/db/schema';
import { isDemoMode } from '@/lib/session';

/** Whoever may change a brand's YouTube setup: its owner or an admin. */
export async function editorOf(projectId: number) {
  const user = await getCurrentUser();
  if (!user || isDemoMode() || !Number.isInteger(projectId)) return null;
  const project = (await getProjects()).find(({ id }) => id === projectId);
  return project && (isAdmin(user) || project.ownerId === user.id) ? { user, project } : null;
}

export async function adminUser() {
  const user = await getCurrentUser();
  return user && isAdmin(user) && !isDemoMode() ? user : null;
}

export async function audit(userId: number, projectId: number | null, action: string, detail?: string) {
  await (await getDb()).insert(youtubeAuditLogs).values({ userId, projectId, action, detail: detail?.slice(0, 500) });
}
