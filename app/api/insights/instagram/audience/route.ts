import { NextResponse } from 'next/server';
import { getCurrentProject } from '@/lib/data';
import { getCurrentUser, isAdmin } from '@/lib/auth';
import { refreshInstagramAudience } from '@/lib/instagram-audience';

export const maxDuration = 90;

export async function POST(request: Request) {
  const [project, user] = await Promise.all([getCurrentProject(), getCurrentUser()]);
  if (!project || !user || (!isAdmin(user) && project.ownerId !== user.id) || process.env.DEMO_MODE === '1') {
    return NextResponse.json({ error: 'Project owners and admins can refresh Instagram audience analytics.' }, { status: 403 });
  }
  try {
    await refreshInstagramAudience(project, new URL(request.url).searchParams.get('account') ?? undefined);
    return NextResponse.json({ refreshed: true });
  } catch (error) {
    const message = error instanceof Error && /^(Connect an owned Instagram|Meta could not verify)/.test(error.message)
      ? error.message : 'Could not refresh Instagram audience analytics.';
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
