'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle2, RefreshCw, AlertTriangle } from 'lucide-react';

type Summary = { inserted?: number; analyzed?: number }[];

export function RefreshButton() {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const router = useRouter();

  const [stage, setStage] = useState<string | null>(null);
  const phase = stage === 'queued' ? 'Waiting for the worker…'
    : stage === 'collecting' ? 'Collecting from sources…'
    : stage === 'analysing' ? 'AI analysis running…'
    : progress < 35 ? 'Querying sources…'
    : progress < 75 ? 'AI analysis running…'
    : 'Almost done…';

  /** Follow a queued refresh until it finishes. Collected mentions show as soon as collection is done. */
  async function follow(runId: number) {
    const ceiling = { queued: 8, collecting: 60, analysing: 95 } as Record<string, number>;
    let shownCollected = false;
    for (;;) {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      const res = await fetch(`/api/refresh?run=${runId}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const run = await res.json() as { status: string; inserted: number | null; analysed: number | null; error: string | null };
      setStage(run.status);
      const top = ceiling[run.status];
      if (top) setProgress((p) => Math.max(p, Math.min(top, p + (top - p) * 0.15)));
      if (run.status === 'analysing' && !shownCollected) { shownCollected = true; router.refresh(); }
      if (top) continue;
      return run;
    }
  }

  async function refresh() {
    setBusy(true);
    setProgress(2);
    setStage(null);
    // Without a queue the request lasts the whole refresh and says nothing on the way: show it working.
    timerRef.current = setInterval(() => {
      setProgress((p) => Math.min(93, p + (93 - p) * 0.03));
    }, 400);
    try {
      const res = await fetch('/api/refresh', { method: 'POST' });
      if (!res.ok) {
        setProgress(100);
        setFailed(true);
        setToast(res.status === 504
          ? 'The update ran out of time and was stopped. Some sources may not have been checked.'
          : `Update failed (HTTP ${res.status}).`);
        return;
      }
      const started = await res.json() as { queued?: boolean; runId?: number; joined?: boolean; skipped?: boolean; summary?: Summary };
      if (started.queued && started.runId) {
        if (timerRef.current) clearInterval(timerRef.current);
        setStage('queued');
        const run = await follow(started.runId);
        setProgress(100);
        setFailed(run.status === 'failed');
        setToast(run.status === 'done'
          ? `Update complete: ${run.inserted ?? 0} new mentions, ${run.analysed ?? 0} analyzed by AI.`
          : run.status === 'partial'
            ? `Collected ${run.inserted ?? 0} new mentions. AI analysis failed and will be tried again: ${run.error ?? ''}`
            : `Update failed: ${run.error ?? 'unknown error'}`);
        router.refresh();
        return;
      }
      // Without a queue the refresh ran inside the request.
      const data = started;
      setProgress(100);
      if (data.skipped) {
        setFailed(true);
        setToast('An update for this project is already running: try again in a minute.');
      } else {
        const inserted = (data.summary ?? []).reduce((s, r) => s + (r.inserted ?? 0), 0);
        const analyzed = (data.summary ?? []).reduce((s, r) => s + (r.analyzed ?? 0), 0);
        setFailed(false);
        setToast(`Update complete: ${inserted} new mentions, ${analyzed} analyzed by AI.`);
      }
      router.refresh();
    } catch {
      setFailed(true);
      setToast('Update failed, please retry.');
    } finally {
      if (timerRef.current) clearInterval(timerRef.current);
      setTimeout(() => { setBusy(false); setProgress(0); setStage(null); }, 700);
      setTimeout(() => setToast(null), 8000);
    }
  }

  return (
    <>
      <button
        onClick={refresh}
        disabled={busy}
        className="flex items-center justify-center gap-2 rounded-lg bg-sky-500/90 px-3 py-2 text-sm font-medium text-slate-950 transition hover:bg-sky-400 disabled:opacity-60"
      >
        <RefreshCw className={`size-4 ${busy ? 'animate-spin' : ''}`} />
        {busy ? `${Math.round(progress)}%` : 'Refresh now'}
      </button>

      {/* Barra di avanzamento globale in cima allo schermo */}
      {busy && (
        <div className="fixed inset-x-0 top-0 z-[70]">
          <div className="h-1 overflow-hidden bg-sky-950">
            <div
              className="h-full bg-gradient-to-r from-sky-500 via-cyan-300 to-sky-400 transition-[width] duration-500 ease-out"
              style={{ width: `${progress}%` }}
            />
          </div>
          <div className="mx-auto mt-3 flex w-fit items-center gap-2.5 rounded-full border border-sky-500/30 bg-[#0c1226]/95 px-4 py-2 text-xs text-slate-200 shadow-xl backdrop-blur">
            <RefreshCw className="size-3.5 animate-spin text-sky-400" />
            <span>{phase}</span>
            <span className="font-mono tabular-nums text-sky-300">{Math.round(progress)}%</span>
          </div>
        </div>
      )}

      {/* Toast di esito — un fallimento non deve avere l'aria di un successo:
          prima anche "Update failed" usciva col bordo verde e la spunta. */}
      {toast && !busy && (
        <div className={`fixed bottom-5 left-1/2 z-[70] flex max-w-[90vw] -translate-x-1/2 items-center gap-2 rounded-full border bg-[#0c1226]/95 px-4 py-2.5 text-xs text-slate-200 shadow-xl backdrop-blur ${
          failed ? 'border-amber-500/40' : 'border-emerald-500/30'
        }`}>
          {failed
            ? <AlertTriangle className="size-4 shrink-0 text-amber-400" />
            : <CheckCircle2 className="size-4 shrink-0 text-emerald-400" />}
          {toast}
        </div>
      )}
    </>
  );
}
