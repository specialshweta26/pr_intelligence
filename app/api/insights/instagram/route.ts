import { NextResponse } from 'next/server';
import { getCurrentProject } from '@/lib/data';
import { getCurrentUser, isAdmin } from '@/lib/auth';
import { collectInstagramInsights } from '@/lib/instagram-insights';
import { ownedInstagramConnection } from '@/lib/owned-instagram';
import { SocialAccountError } from '@/lib/social-account-platforms';
import { syncInstagramAccount } from '@/lib/social-accounts';

export const maxDuration = 60;

export async function POST(request: Request) {
  const [project, user] = await Promise.all([getCurrentProject(), getCurrentUser()]);
  if (!project || !user || (!isAdmin(user) && project.ownerId !== user.id) || process.env.DEMO_MODE === '1') {
    return NextResponse.json({ error: 'Project owners and admins can refresh owned Instagram analytics.' }, { status: 403 });
  }
  try {
    const { accountId } = await ownedInstagramConnection(project, new URL(request.url).searchParams.get('account') ?? undefined);
    if (!accountId) return NextResponse.json({ error: 'Connect an Instagram account first.' }, { status: 400 });
    await syncInstagramAccount(project, accountId);
    await collectInstagramInsights(project, accountId, { force: true });
    return NextResponse.json({ refreshed: true });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof SocialAccountError ? error.message : 'Could not refresh Instagram analytics.',
    }, { status: 502 });
  }
}
