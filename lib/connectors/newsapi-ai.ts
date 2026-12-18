import { cfg } from '@/lib/connector-config';
import type { Connector, RawMention } from './types';
import { excerptAround, stripHtml, truncate } from './util';

// NewsAPI.ai (Event Registry). Not the same company as NewsAPI.org: the keys do not work for each other.
// One search costs one token and returns up to 100 articles of the last month with their full text.
const ENDPOINT = 'https://eventregistry.org/api/v1/article/getArticles';
const MAX_TERMS = 15;
const languages: Record<string, string> = { en: 'eng', hi: 'hin', it: 'ita', es: 'spa', fr: 'fra', de: 'deu', pt: 'por' };
const locations: Record<string, string> = { in: 'http://en.wikipedia.org/wiki/India' };

type Article = {
  uri?: string; title?: string; body?: string; url?: string; lang?: string; dateTimePub?: string; dateTime?: string;
  source?: { title?: string; uri?: string }; authors?: { name?: string }[];
};

/** Some outlets end every article with a list of other headlines. A long text that names the brand only there is about something else. */
export function onlyInClosingLinks(title: string, body: string, terms: string[]) {
  const text = body.toLowerCase();
  const named = terms.map((term) => term.toLowerCase());
  if (text.length < 1500 || named.some((term) => title.toLowerCase().includes(term))) return false;
  const first = Math.min(...named.map((term) => text.indexOf(term)).filter((at) => at >= 0));
  return Number.isFinite(first) && text.length - first < 320;
}

/** Keeps the part of the article that names the brand, so a mention deep in the text is not lost. */
function toMention(article: Article, terms: string[], country?: string): RawMention | null {
  const date = new Date(article.dateTimePub ?? article.dateTime ?? '');
  if (!article.title || !article.url || !/^https?:\/\//i.test(article.url) || Number.isNaN(date.getTime())) return null;
  const body = stripHtml(article.body ?? '');
  if (onlyInClosingLinks(article.title, body, terms)) return null;
  const term = terms.find((entry) => body.toLowerCase().includes(entry.toLowerCase())) ?? '';
  return {
    source: 'newsapi_ai', externalId: article.uri || article.url, url: article.url, title: truncate(stripHtml(article.title), 300),
    content: excerptAround(body, term, 1500) || article.title, publishedAt: date, community: article.source?.title || article.source?.uri,
    author: article.authors?.flatMap(({ name }) => name ?? []).join(', ') || undefined,
    language: Object.keys(languages).find((code) => languages[code] === article.lang), country,
  };
}

export const newsapiAi: Connector = {
  id: 'newsapi_ai', label: 'NewsAPI.ai', tier: 'freekey',
  enabled: () => Boolean(cfg('NEWSAPI_AI_KEY')),
  disabledReason: 'Requires a NewsAPI.ai key (newsapi.ai), which is not a newsapi.org key: enter it here in Settings',
  async fetchMentions(query) {
    const apiKey = cfg('NEWSAPI_AI_KEY')?.trim();
    const terms = [...new Set(query.anyTerms.map((term) => term.trim()).filter(Boolean))].slice(0, MAX_TERMS);
    if (!apiKey || !terms.length) return [];
    const country = query.countries.map((code) => code.toLowerCase()).find((code) => locations[code]);
    const lang = query.languages.flatMap((code) => languages[code.toLowerCase()] ?? []);
    const response = await fetch(ENDPOINT, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20000), cache: 'no-store', redirect: 'error',
      // The key goes in the body, never in the address.
      body: JSON.stringify({
        apiKey, keyword: terms, keywordOper: 'or', ...(lang.length ? { lang } : {}), ...(country ? { sourceLocationUri: locations[country] } : {}),
        resultType: 'articles', articlesSortBy: 'date', articlesCount: 100, articleBodyLen: -1, isDuplicateFilter: 'skipDuplicates', forceMaxDataTimeWindow: 31,
        // Searches reach back 31 days on this plan.
        ...(query.since ? { dateStart: new Date(Math.max(query.since.getTime(), Date.now() - 31 * 86_400_000)).toISOString().slice(0, 10) } : {}),
      }),
    });
    const data = await response.json().catch(() => null) as { error?: string; articles?: { results?: Article[] } } | null;
    if (response.status === 401 || /api ?key|not (?:recognized|valid)/i.test(data?.error ?? '')) {
      throw new Error('NewsAPI.ai rejected the API key. Check it in Settings → Sources → NewsAPI.ai.');
    }
    if (response.status === 403 || response.status === 429 || /token|quota|limit/i.test(data?.error ?? '')) {
      throw new Error('NewsAPI.ai refused the search, probably because its tokens are used up. Check your newsapi.ai account.');
    }
    if (!response.ok || data?.error || !Array.isArray(data?.articles?.results)) throw new Error(`NewsAPI.ai search failed (HTTP ${response.status}).`);
    return data.articles.results.map((article) => toMention(article, terms, country)).filter((mention) => mention !== null);
  },
};
