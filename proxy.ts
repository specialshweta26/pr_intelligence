import { NextResponse, type NextRequest } from 'next/server';
import { mergeRadarParams, radarPage, radarParams, radarScopeCookie, radarScopeHeader, readRadarScope, usesDefaultPeriod } from '@/lib/radar-scope';
import { SESSION_COOKIE, verifySession } from '@/lib/session';

// Protezione dell'intera app: richiede una sessione utente valida.
// Esclusi: login, /api/auth, cron (protetto da CRON_SECRET), report
// condivisi e l'endpoint MCP (protetto dal suo token, non da un cookie).
export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const requestHeaders = new Headers(req.headers);
  requestHeaders.delete(radarScopeHeader);
  const next = () => NextResponse.next({ request: { headers: requestHeaders } });
  // Public read-only demo: no auth gate at all.
  if (process.env.DEMO_MODE === '1') return next();
  if (pathname.startsWith('/login')
    || pathname.startsWith('/api/auth') || pathname.startsWith('/api/cron/')
    || pathname.startsWith('/share/')
    || pathname.startsWith('/api/mcp') || pathname === '/api/webhooks/instagram') {
    return next();
  }
  // Verifica la firma del cookie di sessione (senza toccare il DB)
  if (verifySession(req.cookies.get(SESSION_COOKIE)?.value) !== null) {
    const scopedGraph = pathname === '/api/studio' && req.nextUrl.searchParams.has('rs')
      && (req.method === 'GET' || req.method === 'POST');
    const scopedReport = ['/api/report/periodic', '/api/export/periodic', '/api/export/report', '/api/report/comment', '/api/report/custom'].includes(pathname)
      && req.nextUrl.searchParams.has('rs');
    const scopedInstagram = ['/api/insights/instagram', '/api/insights/instagram/audience', '/insights/instagram'].includes(pathname)
      && req.method === 'POST' && req.nextUrl.searchParams.has('rs');
    // A server action renders its page again, so that render needs the period the page was showing.
    const scopedAction = ['/media/outlets', '/timeline', '/intelligence/evidence'].includes(pathname) && req.method === 'POST';
    if (scopedAction || scopedGraph || scopedReport || scopedInstagram || (radarPage(pathname) && (req.method === 'GET' || req.method === 'HEAD'))) {
      const saved = req.cookies.get(radarScopeCookie)?.value;
      const incoming = req.nextUrl.searchParams;
      const effective = saved ? mergeRadarParams(incoming, new URLSearchParams(saved)) : incoming;
      const scope = readRadarScope(effective)
        ?? (usesDefaultPeriod(pathname, incoming) ? readRadarScope(new URLSearchParams({ rs: '1' })) : null);
      if (scope) requestHeaders.set(radarScopeHeader, radarParams(scope).toString());
    }
    return next();
  }
  if (pathname.startsWith('/api/')) {
    return NextResponse.json({ error: 'non autorizzato' }, { status: 401 });
  }
  const url = req.nextUrl.clone();
  url.pathname = '/login';
  url.search = '';
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ['/((?!_next|favicon\\.ico|.*\\.(?:png|jpg|jpeg|svg|ico|webp)).*)'],
};
