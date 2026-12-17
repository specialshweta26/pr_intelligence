import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { getCurrentProject } from '@/lib/data';
import { getCurrentUser, userAiEnabled } from '@/lib/auth';
import { getDb, getMeta, setMeta } from '@/lib/db';
import { mentions } from '@/lib/db/schema';
import { getStoredKey } from '@/lib/connector-credentials';
import { creatorPlatform, parseCreatorSnapshot, type CreatorSnapshot } from '@/lib/creator-enrichment';
import { projectCoverage } from '@/lib/one8-coverage';

export async function POST(request: Request) {
  const [user, project] = await Promise.all([getCurrentUser(), getCurrentProject()]);
  if (!userAiEnabled(user) || !project || process.env.DEMO_MODE === '1') {
    return NextResponse.json({ error: 'Creator enrichment is unavailable for this account.' }, { status: 403 });
  }
  const input = await request.json().catch(() => null) as { source?: unknown; handle?: unknown } | null;
  if (typeof input?.source !== 'string' || typeof input.handle !== 'string') {
    return NextResponse.json({ error: 'Choose a creator with a platform handle.' }, { status: 400 });
  }
  const { source, handle } = input;
  const platform = creatorPlatform(source, handle);
  if (!platform) return NextResponse.json({ error: 'This source or handle is unsupported.' }, { status: 400 });

  const db = await getDb();
  const [observed] = await db.select({ id: mentions.id }).from(mentions)
    .where(and(projectCoverage(project).where, eq(mentions.source, source), eq(mentions.authorHandle, handle))).limit(1);
  if (!observed) return NextResponse.json({ error: 'This creator is outside the current brand coverage.' }, { status: 404 });

  const cacheKey = `creator:lolly:${project.id}:${platform}:${handle.toLowerCase()}`;
  const cached = await getMeta<CreatorSnapshot>(cacheKey);
  if (cached && Date.now() - Date.parse(cached.fetchedAt) < 86400_000) {
    return NextResponse.json({ snapshot: cached });
  }
  const token = await getStoredKey('LOLLY_API_KEY') ?? process.env.LOLLY_API_KEY?.trim();
  if (!token) return NextResponse.json({ error: 'Add a Lolly key in Sources first.' }, { status: 400 });

  const url = new URL('https://api-app.lolly.com/api/public/v1/influencers/lookup');
  url.searchParams.set('platform', platform);
  url.searchParams.set('username', handle.slice(1));
  try {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20_000),
    });
    if (response.status === 202) return NextResponse.json({ pending: true }, { status: 202 });
    if (!response.ok) {
      const errors: Record<number, string> = {
        401: 'Lolly rejected this API key.',
        402: 'This Lolly account has run out of credits.',
        403: 'This key lacks access to creator lookup.',
        404: 'Lolly has no report for this creator.',
        429: 'Lolly is rate-limiting requests. Try again later.',
      };
      return NextResponse.json({ error: errors[response.status] ?? 'Lolly could not complete the request.' }, { status: 502 });
    }
    const snapshot = parseCreatorSnapshot(await response.json(), new Date().toISOString());
    await setMeta(cacheKey, snapshot);
    return NextResponse.json({ snapshot });
  } catch {
    return NextResponse.json({ error: 'Lolly did not return a usable response.' }, { status: 502 });
  }
}
