'use client';

import { useEffect, useState } from 'react';

/** React 19.3 canary in Next 16.2.10 sometimes receives a large page after a click on a link and does not show it until something else on the page changes.
 * This component draws nothing. It updates itself shortly after each click, which makes React show the page. Remove it when a Next upgrade makes it unnecessary. */
export function NavigationNudge() {
  const [, update] = useState(0);
  useEffect(() => {
    let timers: number[] = [];
    const nudge = () => {
      timers.forEach(clearTimeout);
      timers = [150, 400, 800, 1500, 3000, 6000].map((wait) => window.setTimeout(() => update((count) => count + 1), wait));
    };
    document.addEventListener('click', nudge, true);
    return () => { document.removeEventListener('click', nudge, true); timers.forEach(clearTimeout); };
  }, []);
  return null;
}
