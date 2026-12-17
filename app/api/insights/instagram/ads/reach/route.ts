import { NextResponse } from 'next/server';
import { getCurrentUser, isAdmin } from '@/lib/auth';
import { getCurrentProject } from '@/lib/data';
import { collectAdReach } from '@/lib/instagram-ad-reach';
import { adPlatforms, type AdPlatform } from '@/lib/instagram-ads';

export const maxDuration = 120;
const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value));

export async function POST(request: Request) {
  const [project, user] = await Promise.all([getCurrentProject(), getCurrentUser()]);
  if (!project || !user || (!isAdmin(user) && project.ownerId !== user.id) || process.env.DEMO_MODE === '1') {
    return NextResponse.json({ error: 'Project owners and admins can read the reach of ads.' }, { status: 403 });
  }
  const params = new URL(request.url).searchParams;
  const [start, end, network] = ['start', 'end', 'network'].map((name) => params.get(name) ?? '');
  if (!isDay(start) || !isDay(end) || start > end || (network && !Object.hasOwn(adPlatforms, network))) return NextResponse.json({ error: 'Choose a valid period.' }, { status: 400 });
  try {
    await collectAdReach(project.id, { start, end }, (network || undefined) as AdPlatform | undefined);
    return NextResponse.json({ ready: true });
  } catch {
    return NextResponse.json({ error: 'Could not read the reach of ads.' }, { status: 502 });
  }
}
