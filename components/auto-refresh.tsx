'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';

// Se i dati sono più vecchi di 2 ore, lancia un refresh in background
// all'apertura dell'app: sostituisce il cron ravvicinato non disponibile
// sul piano free di Vercel.
export const QUERY_PLAN_CHANGED = 'agilitas:query-plan-changed';

export function AutoRefresh({ stale, projectId }: { stale: boolean; projectId?: number }) {
  const router = useRouter();
  const fired = useRef(false);

  useEffect(() => {
    if (!stale || fired.current) return;
    fired.current = true;
    fetch('/api/refresh', { method: 'POST' })
      .then(() => router.refresh())
      .catch(() => {});
  }, [stale, router]);

  useEffect(() => {
    if (!projectId) return;
    function refreshOnQuerySave(event: StorageEvent) {
      if (event.key === QUERY_PLAN_CHANGED && event.newValue?.startsWith(`${projectId}:`)) router.refresh();
    }
    window.addEventListener('storage', refreshOnQuerySave);
    return () => window.removeEventListener('storage', refreshOnQuerySave);
  }, [projectId, router]);

  return null;
}
