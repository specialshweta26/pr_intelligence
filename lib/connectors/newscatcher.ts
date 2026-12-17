import { cfg } from '@/lib/connector-config';
import type { Connector, RawMention } from './types';
import { fetchJson, stripHtml, truncate } from './util';

type Article = {
  id?: string;
  title?: string;
  link?: string;
  published_date?: string;
  description?: string;
  name_source?: string;
  domain_url?: string;
  author?: string;
  language?: string;
  country?: string;
};

function toMention(article: Article): RawMention | null {
  if (!article.title || !article.link || !article.published_date) return null;
  if (!/^https?:\/\//i.test(article.link)) return null;
  const timestamp = article.published_date.replace(' ', 'T');
  const publishedAt = new Date(/(?:Z|[+-]\d\d:?\d\d)$/i.test(timestamp) ? timestamp : `${timestamp}Z`);
  if (Number.isNaN(publishedAt.getTime())) return null;
  const title = truncate(stripHtml(article.title), 300);
  return {
    source: 'newscatcher', externalId: article.id || article.link, title, url: article.link,
    content: truncate(stripHtml(article.description || title), 1500), publishedAt,
    community: article.name_source || article.domain_url,
    author: article.author, language: article.language, country: article.country,
  };
}

export const newscatcher: Connector = {
  id: 'newscatcher', label: 'NewsCatcher', tier: 'premium',
  enabled: () => Boolean(cfg('NEWSCATCHER_API_KEY')),
  disabledReason: 'Add a NewsCatcher News API key in Sources.',
  async fetchMentions(query) {
    const key = cfg('NEWSCATCHER_API_KEY');
    if (!key || !query.anyTerms.length) return [];
    const quote = (term: string) => `"${term.replace(/["\\]/g, '')}"`;
    const groups = [query.anyTerms, ...(query.groups ?? [])].filter((group) => group.length);
    const conditions = groups.map((group) => `(${group.map(quote).join(' OR ')})`);
    conditions.push(...query.allTerms.map(quote));
    conditions.push(...query.excludeTerms.map((term) => `NOT ${quote(term)}`));
    const params = new URLSearchParams({
      q: conditions.join(' AND '), lang: query.languages[0] ?? 'en', from_: '7d', sort_by: 'date', page_size: '50',
    });
    const result = await fetchJson<{ status?: string; articles?: Article[] }>(
      `https://v3-api.newscatcherapi.com/api/search?${params}`, { headers: { 'x-api-token': key } },
    );
    if (result.status === 'error') throw new Error('NewsCatcher rejected the article search.');
    return (result.articles ?? []).map(toMention).filter((article) => article !== null);
  },
};
