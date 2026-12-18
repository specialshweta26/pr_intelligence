import { NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { projects } from '@/lib/db/schema';
import { runPipeline } from '@/lib/pipeline';
import { queueEnabled, queueRefresh } from '@/lib/queue';

export const maxDuration = 300;
export const dynamic = 'force-dynamic';

// Cron giornaliero Vercel: pipeline completa + digest Telegram del mattino.
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'not authorized' }, { status: 401 });
  }
  try {
    if (queueEnabled()) {
      const all = await (await getDb()).select({ id: projects.id }).from(projects);
      const runs = await Promise.all(all.map(({ id }) => queueRefresh(id, 'daily', { digest: true })));
      return NextResponse.json({ queued: runs.length });
    }
    const result = await runPipeline({ full: true, digest: true });
    return NextResponse.json(result);
  } catch (e) {
    console.error('Cron giornaliero fallito:', e);
    return NextResponse.json({ error: String((e as Error).message) }, { status: 500 });
  }
}
