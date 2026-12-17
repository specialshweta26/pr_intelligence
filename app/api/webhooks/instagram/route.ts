import { createHmac, timingSafeEqual } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { projects } from '@/lib/db/schema';
import { saveInstagramMention } from '@/lib/instagram-audience';
import { ownedInstagramConnection, validInstagramId } from '@/lib/owned-instagram';

export const maxDuration = 60;

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const token = process.env.INSTAGRAM_WEBHOOK_VERIFY_TOKEN;
  const challenge = params.get('hub.challenge');
  if (!token || !process.env.META_APP_SECRET || params.get('hub.mode') !== 'subscribe'
    || params.get('hub.verify_token') !== token || !challenge || !/^\d{1,100}$/.test(challenge)) {
    return new Response(null, { status: 403 });
  }
  return new Response(challenge);
}

type InstagramWebhook = { object?: string; entry?: Array<{
  id?: string;
  changes?: Array<{ field?: string; value?: { media_id?: string; comment_id?: string } }>;
}> };

export async function POST(request: Request) {
  const secret = process.env.META_APP_SECRET;
  const signature = request.headers.get('x-hub-signature-256');
  if (!secret || !signature || !/^sha256=[\da-f]{64}$/i.test(signature)) return new Response(null, { status: 403 });
  if (Number(request.headers.get('content-length')) > 262_144) return new Response(null, { status: 413 });
  const body = Buffer.from(await request.arrayBuffer());
  if (body.length > 262_144) return new Response(null, { status: 413 });
  const digest = createHmac('sha256', secret).update(body).digest();
  if (!timingSafeEqual(digest, Buffer.from(signature.slice(7), 'hex'))) return new Response(null, { status: 403 });
  let payload: InstagramWebhook | InstagramWebhook[];
  try {
    payload = JSON.parse(body.toString('utf8'));
  } catch {
    return new Response(null, { status: 400 });
  }
  const envelopes = Array.isArray(payload) ? payload : [payload];
  const entries = envelopes.flatMap((event) => event?.object === 'instagram' && Array.isArray(event.entry) ? event.entry : []);
  const updates = entries.flatMap((entry) => {
    const accountId = entry?.id;
    if (!validInstagramId(accountId) || !Array.isArray(entry.changes)) return [];
    return entry.changes.flatMap((change) => {
      const { media_id: mediaId, comment_id: commentId } = change?.value ?? {};
      return change?.field === 'mentions' && validInstagramId(mediaId) && (!commentId || validInstagramId(commentId))
        ? [{ accountId, mediaId, commentId }] : [];
    });
  });
  if (!updates.length) return new Response(null, { status: 200 });
  const db = await getDb();
  const candidates = await db.select({ id: projects.id, name: projects.name }).from(projects).where(eq(projects.mode, 'listening'));
  const connected = (await Promise.all(candidates.map(async (project) => {
    const { accounts, hasToken } = await ownedInstagramConnection(project);
    return hasToken ? accounts.map((account) => ({ project, ...account })) : [];
  }))).flat();
  const jobs = updates.flatMap(({ accountId, mediaId, commentId }) => connected
    .filter((connection) => connection.accountId === accountId)
    .map(({ project, fallback }) => ({ project, accountId, mediaId, commentId, expectedUsername: fallback ? 'one8globalstore' : undefined })));
  for (let index = 0; index < jobs.length; index += 8) {
    const results = await Promise.allSettled(jobs.slice(index, index + 8).map(({ project, accountId, mediaId, commentId, expectedUsername }) =>
      saveInstagramMention(project, accountId, mediaId, commentId, expectedUsername)));
    if (results.some((result) => result.status === 'rejected')) return new Response(null, { status: 503 });
  }
  return new Response(null, { status: 200 });
}
