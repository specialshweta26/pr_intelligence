import { NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { getLocale } from '@/lib/i18n';

export async function POST() {
  if (!await getCurrentUser()) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const response = NextResponse.json({ locale: await getLocale() });
  response.cookies.delete('sr_locale');
  return response;
}
