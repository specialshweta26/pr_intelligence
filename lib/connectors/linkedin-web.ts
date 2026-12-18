import type { Connector, RawMention } from './types';
import { booleanQuery } from './types';
import { publishedDate, truncate } from './util';
import { cfg } from '@/lib/connector-config';

// LinkedIn (web): post e articoli PUBBLICI di terzi trovati tramite l'indice di
// ricerca Tavily (API ufficiale, piano gratuito 1.000 ricerche/mese; a noi ne
// serve 1 per progetto per ciclo). Modello di acquisizione DIVERSO da
// "LinkedIn (page)" (API ufficiale LinkedIn): qui arrivano estratti parziali,
// senza metriche di engagement, ma di qualsiasi autore pubblico.
// Legale: si interroga l'API di Tavily, non i server LinkedIn.
// Si attiva con TAVILY_API_KEY (da app.tavily.com).

type TavilyResult = {
  title?: string;
  url?: string;
  content?: string;
  published_date?: string;
};

/** "Mario Rossi on LinkedIn: testo…" / "… | LinkedIn" → autore e titolo puliti. */
function parseTitle(raw: string): { author?: string; title: string } {
  const m = raw.match(/^(.{2,80}?) (?:on|su|auf|en|sur) LinkedIn[:：]\s*(.*)$/i);
  if (m) return { author: m[1].trim(), title: m[2].trim() || m[1].trim() };
  return { title: raw.replace(/\s*[|–-]\s*LinkedIn\s*$/i, '').trim() };
}

/**
 * When a LinkedIn post was made, read from its id: the first 41 bits of an activity, ugcPost or share id are
 * the milliseconds since 1970. The search index often has no date, and the time it was found is not the date.
 */
export function linkedinPostDate(url: string): Date | null {
  const match = decodeURIComponent(url).match(/(?:activity|ugcPost|share)[-:](\d{18,20})/);
  if (!match) return null;
  const ms = Number(BigInt(match[1]) / BigInt(4_194_304)); // the top 41 bits: shift right by 22
  // LinkedIn began in 2003: anything outside its lifetime is not a post id.
  return ms > Date.UTC(2003, 0, 1) && ms < Date.now() + 86_400_000 ? new Date(ms) : null;
}

/** Posts and articles only: job ads, profiles and company pages are not coverage. Tracking parameters removed, so one post is one item. */
export function linkedinItemUrl(raw: string): string | null {
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (!url.hostname.endsWith('linkedin.com') || !/^\/(posts|pulse|feed\/update)\//.test(url.pathname)) return null;
  return `https://www.linkedin.com${url.pathname.replace(/\/$/, '')}`;
}

function rangeFrom(since?: Date) {
  if (!since) return 'week';
  const days = (Date.now() - since.getTime()) / 86_400_000;
  return days <= 1 ? 'day' : days <= 7 ? 'week' : days <= 31 ? 'month' : 'year';
}

export const linkedinWeb: Connector = {
  id: 'linkedin_web',
  label: 'LinkedIn (web)',
  tier: 'freekey',
  enabled: () => Boolean(cfg('TAVILY_API_KEY')),
  disabledReason: 'Requires a free Tavily API key (app.tavily.com, 1,000 searches/month): enter it here',
  async fetchMentions(q) {
    const query = booleanQuery(q);
    if (!query) return [];

    const res = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg('TAVILY_API_KEY')}`,
      },
      body: JSON.stringify({
        query,
        include_domains: ['linkedin.com'],
        // Tavily searches by period, not from a date: the smallest period that reaches the resume point.
        time_range: rangeFrom(q.since),
        max_results: 20,
        search_depth: 'basic',
      }),
      signal: AbortSignal.timeout(20000),
      cache: 'no-store',
    });
    const text = await res.text();
    if (!res.ok) {
      let reason = '';
      try {
        const body = JSON.parse(text) as { detail?: { error?: string } | string; error?: string };
        reason = typeof body.detail === 'string' ? body.detail : body.detail?.error ?? body.error ?? '';
      } catch { /* corpo non JSON */ }
      throw new Error(`Tavily HTTP ${res.status}${reason ? `: ${truncate(reason, 200)}` : ''}`);
    }
    const data = JSON.parse(text) as { results?: TavilyResult[] };

    return (data.results ?? []).flatMap((r) => {
      const url = r.url ? linkedinItemUrl(r.url) : null;
      if (!url) return [];
      const { author, title } = parseTitle(r.title ?? '');
      // The post's own id first; then the index's date; with neither, no date, and collection leaves the item out.
      const published = linkedinPostDate(url) ?? publishedDate(r.published_date);
      const mention: RawMention = {
        source: 'linkedin_web',
        externalId: url,
        url,
        title: truncate(title, 300),
        content: truncate(r.content ?? title, 800),
        author,
        authorHandle: author,
        community: url.includes('/pulse/') ? 'article' : 'post',
        publishedAt: published,
      };
      return mention.content ? [mention] : [];
    });
  },
};
