'use client';

import { useEffect } from 'react';
import { LOGO_SLASH } from '@/lib/brand-logo';

/**
 * The browser tab shows the Agilitas slash with a dot for the current brand: green when
 * the conversation is positive, amber when neutral, red when it turns negative or an
 * alert is firing.
 */
export function LiveFavicon({ sentiment, alerts }: { sentiment: number | null; alerts: number }) {
  useEffect(() => {
    const mood = alerts > 0 || (sentiment !== null && sentiment < -0.15)
      ? '#ef4444' : sentiment !== null && sentiment > 0.15 ? '#10b981' : '#f59e0b';
    const bars = LOGO_SLASH.map(({ d, fill }) => `<path d="${d}" fill="${fill}"/>`).join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#fff"/>`
      + `<g transform="translate(28 32) scale(1.5) translate(-56.36 -16.13)">${bars}</g>`
      + `<circle cx="51" cy="51" r="9" fill="${mood}" stroke="#fff" stroke-width="3"/></svg>`;
    let link = document.querySelector<HTMLLinkElement>('link[rel="icon"][data-live]');
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      link.type = 'image/svg+xml';
      link.dataset.live = '';
      document.head.appendChild(link);
    }
    link.href = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  }, [sentiment, alerts]);

  return null;
}
