'use client';

import { useState } from 'react';
import { marked } from 'marked';
import { Loader2, UserSearch } from 'lucide-react';
import type { CreatorSnapshot } from '@/lib/creator-enrichment';

export function InfluencerButton({ author, source }: { author: string; source: string }) {
  const [profile, setProfile] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function generate() {
    if (profile) { setOpen(!open); return; }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/influencer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ author, source }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'error');
      setProfile(data.profile);
      setOpen(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button onClick={generate} disabled={busy}
        title="AI profile + outreach draft"
        className="shrink-0 rounded-md p-1 text-slate-500 transition hover:bg-sky-500/15 hover:text-sky-300 disabled:opacity-60">
        {busy ? <Loader2 className="size-3.5 animate-spin" /> : <UserSearch className="size-3.5" />}
      </button>
      {error && <span className="text-[10px] text-red-400">{error}</span>}
      {profile && open && (
        <div className="brief-md col-span-full mt-1 w-full rounded-lg border border-sky-500/20 bg-sky-500/5 px-4 py-3 text-sm text-slate-300"
          dangerouslySetInnerHTML={{ __html: marked.parse(profile) as string }} />
      )}
    </>
  );
}

export function CreatorEnrichmentButton({ handle, source }: { handle: string; source: string }) {
  const [snapshot, setSnapshot] = useState<CreatorSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const format = new Intl.NumberFormat('en', { maximumFractionDigits: 2 });

  async function loadCreator() {
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/influencer/enrich', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ handle, source }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'Creator lookup failed.');
      if (result.pending) {
        setMessage('Lolly is preparing the report. Check again shortly.');
      } else {
        setSnapshot(result.snapshot);
      }
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const metrics = snapshot ? [
    snapshot.followers === null ? null : `${format.format(snapshot.followers)} followers`,
    snapshot.engagementRate === null ? null : `${format.format(snapshot.engagementRate)}% engagement rate`,
    snapshot.audienceCountry === null ? null : `top audience market ${snapshot.audienceCountry}`,
  ].filter(Boolean) : [];
  return snapshot ? (
    <p className="basis-full text-xs text-slate-400">
      Lolly · {metrics.length ? metrics.join(' · ') : 'No supported metrics returned'}
    </p>
  ) : (
    <>
      <button type="button" disabled={busy} onClick={loadCreator} title="Uses Lolly credits when a new report is needed"
        className="rounded border border-[var(--border)] px-2 py-1 text-xs text-sky-300 hover:bg-white/5 disabled:opacity-60">
        {busy ? 'Checking Lolly…' : 'Enrich with Lolly'}
      </button>
      {message && <p role="status" className="basis-full text-xs text-slate-400">{message}</p>}
    </>
  );
}
