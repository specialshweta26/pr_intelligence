import { NextResponse } from 'next/server';
import { getCurrentProject } from '@/lib/data';
import { getCurrentUser, isAdmin } from '@/lib/auth';
import { collectAds } from '@/lib/instagram-ads';

export const maxDuration = 60;

export async function POST() {
  const [project, user] = await Promise.all([getCurrentProject(), getCurrentUser()]);
  if (!project || !user || (!isAdmin(user) && project.ownerId !== user.id) || process.env.DEMO_MODE === '1') {
    return NextResponse.json({ error: 'Project owners and admins can refresh ads.' }, { status: 403 });
  }
  try {
    const { days, issues } = await collectAds(project, { force: true, budgetMs: 40_000 });
    return issues.length && !days ? NextResponse.json({ error: issues.join(' ') }, { status: 502 }) : NextResponse.json({ refreshed: true });
  } catch {
    return NextResponse.json({ error: 'Could not refresh ads.' }, { status: 502 });
  }
}
