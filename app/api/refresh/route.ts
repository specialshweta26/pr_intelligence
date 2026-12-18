import { NextResponse } from 'next/server';
import { runPipeline } from '@/lib/pipeline';
import { getCurrentProject } from '@/lib/data';
import { queueEnabled, queueRefresh, readRun } from '@/lib/queue';

export const maxDuration = 300;
export const dynamic = 'force-dynamic';

// "Refresh now": a full refresh of the brand being viewed. With the queue it only asks the worker and returns
// the run, which the button follows; without one (serverless, demo) it runs here as before.
// The morning digest is left to the daily refresh, so a click never sends a notification.
export async function POST() {
  try {
    const project = await getCurrentProject();
    if (!project) return NextResponse.json({ error: 'Select a project to refresh.' }, { status: 404 });
    if (queueEnabled()) {
      const { runId, joined } = await queueRefresh(project.id, 'manual');
      return NextResponse.json({ queued: true, runId, joined });
    }
    const result = await runPipeline({ full: true, projectId: project.id });
    return NextResponse.json(result);
  } catch (e) {
    console.error('Refresh failed:', e);
    return NextResponse.json({ error: String((e as Error).message) }, { status: 500 });
  }
}

/** Where a queued refresh has got to, for the button. */
export async function GET(request: Request) {
  const project = await getCurrentProject();
  const runId = Number(new URL(request.url).searchParams.get('run'));
  if (!project || !Number.isInteger(runId)) return NextResponse.json({ error: 'Unknown refresh.' }, { status: 404 });
  const run = await readRun(runId);
  if (!run || run.projectId !== project.id) return NextResponse.json({ error: 'Unknown refresh.' }, { status: 404 });
  return NextResponse.json({ status: run.status, inserted: run.inserted, analysed: run.analysed, error: run.error });
}
