import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt } from 'drizzle-orm';
import { isAdmin } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { marketingTokens, projects, users } from '@/lib/db/schema';
import { audit, capabilitiesOf, settingsOf, type Actor } from './access';

const PREFIX = 'agm_';
const DAYS = 90;
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

/** A new personal key for one brand. It is shown once; only its hash is kept. */
export async function makeToken(actor: Actor, label: string) {
  const token = PREFIX + randomBytes(32).toString('base64url');
  await (await getDb()).insert(marketingTokens).values({ projectId: actor.projectId, userId: actor.userId, tokenHash: hash(token), label, expiresAt: new Date(Date.now() + DAYS * 86_400_000) });
  await audit(actor, null, 'chat key made', label);
  return token;
}
export async function tokensOf(actor: Actor) {
  return (await getDb()).select({ id: marketingTokens.id, label: marketingTokens.label, expiresAt: marketingTokens.expiresAt, lastUsedAt: marketingTokens.lastUsedAt }).from(marketingTokens)
    .where(and(eq(marketingTokens.projectId, actor.projectId), eq(marketingTokens.userId, actor.userId))).orderBy(marketingTokens.id);
}
export async function removeToken(actor: Actor, id: number) {
  await (await getDb()).delete(marketingTokens).where(and(eq(marketingTokens.id, id), eq(marketingTokens.projectId, actor.projectId), eq(marketingTokens.userId, actor.userId)));
  await audit(actor, null, 'chat key removed');
}

/** Who a key belongs to, with the roles that person has right now. A role taken away works at once. */
export async function actorOfToken(token: string | null): Promise<Actor | null> {
  if (!token?.startsWith(PREFIX)) return null;
  const db = await getDb();
  const [row] = await db.select({ id: marketingTokens.id, user: users, project: projects }).from(marketingTokens).innerJoin(users, eq(users.id, marketingTokens.userId)).innerJoin(projects, eq(projects.id, marketingTokens.projectId))
    .where(and(eq(marketingTokens.tokenHash, hash(token)), gt(marketingTokens.expiresAt, new Date())));
  if (!row || !(isAdmin(row.user) || row.project.ownerId === row.user.id || row.project.visibility === 'shared') || !(await settingsOf(row.project.id)).enabled) return null;
  const caps = await capabilitiesOf(row.user, row.project);
  if (!caps.size) return null;
  await db.update(marketingTokens).set({ lastUsedAt: new Date() }).where(eq(marketingTokens.id, row.id));
  return { userId: row.user.id, projectId: row.project.id, caps, via: 'mcp' };
}
