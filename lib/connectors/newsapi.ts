import type { Connector, RawMention } from './types';
import { truncate } from './util';
import { cfg } from '@/lib/connector-config';

// NewsAPI.org: aggregatore di ~150.000 testate con ricerca full-text booleana.
// Tier developer gratuito (100 richieste/giorno, no uso commerciale);
// produzione da $449/mese. Si attiva con NEWSAPI_KEY.

type Article = {
  title?: string; description?: string; url: string; publishedAt?: string;
  source?: { name?: string }; author?: string;
};

type SearchResponse = { status?: string; code?: string; articles?: Article[] };

function requestError(status: number, code?: string) {
  if (code === 'apiKeyDisabled') return 'NewsAPI key is disabled. Replace it in Settings → Sources → NewsAPI.';
  if (code === 'apiKeyExhausted' || code === 'rateLimited') return 'NewsAPI quota reached. Check your NewsAPI account.';
  if (status === 401 || code === 'apiKeyInvalid' || code === 'apiKeyMissing') {
    return 'NewsAPI rejected the API key (HTTP 401). Replace it in Settings → Sources → NewsAPI.';
  }
  return `NewsAPI search failed (HTTP ${status}).`;
}

export const newsapi: Connector = {
  id: 'newsapi',
  label: 'NewsAPI (150k outlets)',
  tier: 'premium',
  enabled: () => Boolean(cfg('NEWSAPI_KEY')),
  disabledReason: 'Requires a NewsAPI key (newsapi.org): enter it here in Settings',
  async fetchMentions(q) {
    // Sintassi booleana nativa di NewsAPI: AND / OR / NOT con parentesi
    const parts: string[] = [];
    if (q.anyTerms.length) parts.push(`(${q.anyTerms.slice(0, 6).map((t) => `"${t}"`).join(' OR ')})`);
    parts.push(...q.allTerms.map((t) => `AND "${t}"`));
    parts.push(...q.excludeTerms.map((t) => `NOT "${t}"`));
    const query = parts.join(' ');
    if (!query) return [];

    const lang = q.languages[0] ?? 'en';
    const key = cfg('NEWSAPI_KEY')?.trim();
    if (!key) throw new Error('Add a NewsAPI key in Settings → Sources → NewsAPI.');
    const params = new URLSearchParams({ q: query, language: lang, sortBy: 'publishedAt', pageSize: '100' });
    // The free plan searches the last month only; an earlier start is refused.
    if (q.since) params.set('from', new Date(Math.max(q.since.getTime(), Date.now() - 29 * 86_400_000)).toISOString().slice(0, 19));
    const response = await fetch(`https://newsapi.org/v2/everything?${params}`, {
      headers: { 'X-Api-Key': key, Accept: 'application/json' },
      signal: AbortSignal.timeout(15000), cache: 'no-store', redirect: 'error',
    });
    const data = await response.json().catch(() => null) as SearchResponse | null;
    if (!response.ok || data?.status === 'error') throw new Error(requestError(response.status, data?.code));
    if (!data || !Array.isArray(data.articles)) throw new Error('NewsAPI returned an invalid article response.');
    return (data.articles ?? []).map((a) => ({
      source: 'newsapi',
      externalId: a.url,
      url: a.url,
      title: truncate(a.title ?? '', 300),
      content: truncate(a.description ?? a.title ?? '', 800),
      author: a.author,
      community: a.source?.name,
      publishedAt: a.publishedAt ? new Date(a.publishedAt) : new Date(),
      language: lang,
    } satisfies RawMention)).filter((m) => m.title);
  },
};
