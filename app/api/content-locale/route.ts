import { NextResponse } from 'next/server';
import { getContentLocale } from '@/lib/content-locale';
import { getCurrentUser } from '@/lib/auth';

export async function POST() {
  if (!await getCurrentUser()) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json({ contentLocale: await getContentLocale() });
}
