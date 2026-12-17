'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

/** Asks for the reach of the period after the page is shown, because Meta can take half a minute to count it. */
export function LoadAdReach({ endpoint }: { endpoint: string }) {
  const router = useRouter();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let open = true;
    fetch(endpoint, { method: 'POST' }).then((response) => {
      if (!open) return;
      if (response.ok) router.refresh();
      else setFailed(true);
    }, () => { if (open) setFailed(true); });
    return () => { open = false; };
  }, [endpoint, router]);
  return <p role="status" className="mb-4 text-xs text-slate-400">{failed ? 'Reach could not be read. Reload the page to try again.' : 'Meta is counting the people reached in this period. This can take half a minute for a large account.'}</p>;
}
