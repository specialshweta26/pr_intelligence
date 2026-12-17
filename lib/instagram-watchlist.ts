const RECHECK_AFTER_MS = 3600_000;
export const INSTAGRAM_HASHTAG_LIMIT = 30;

export function normalizeInstagramHashtags(terms: readonly string[]) {
  const tags = terms.map((term) => term.normalize('NFKC').toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}_]/gu, ''))
    .filter((tag) => tag.length > 0 && tag.length <= 100 && /\p{L}/u.test(tag));
  return [...new Set(tags)].slice(0, INSTAGRAM_HASHTAG_LIMIT);
}

export function instagramWatchlist(project: { name: string; keywords: string[]; instagramHashtags: string[] | null }) {
  if (project.instagramHashtags) return normalizeInstagramHashtags(project.instagramHashtags);
  if (project.name === 'one8 PR Intelligence') return ['one8', 'one8globalstore'];
  if (project.name === 'Agilitas PR Intelligence') return ['agilitas', 'agilitassports'];
  return normalizeInstagramHashtags(project.keywords);
}

/**
 * Every hashtag due in this refresh. The first is always due: Meta only returns the last 24 hours and the
 * main brand tag cannot wait. Others rest for an hour after a complete check, to stay within Meta's request limits.
 * Tags without a usable check come first, in watchlist order, because that order decides who gets the remaining quota.
 */
export function dueInstagramHashtags(tags: string[], results: Pick<InstagramHashtagResult, 'tag' | 'state' | 'checkedAt'>[], now = new Date()) {
  const recent = new Date(now.getTime() - RECHECK_AFTER_MS).toISOString();
  const checked = new Map(results.map(({ tag, state, checkedAt }) => [tag, state === 'ok' ? checkedAt : '']));
  const at = (tag: string) => checked.get(tag) ?? '';
  const [main, ...others] = tags;
  const due = others.filter((tag) => at(tag) < recent).sort((a, b) => (at(a) < at(b) ? -1 : at(a) > at(b) ? 1 : 0));
  return main ? [main, ...due] : [];
}

/** Hashtags worth checking between full refreshes: the main one, and those not known to be about something else. */
export function brandHashtags(tags: string[], results: Pick<InstagramHashtagResult, 'tag' | 'state' | 'found' | 'matched'>[]) {
  const last = new Map(results.map((result) => [result.tag, result]));
  return tags.filter((tag, index) => {
    const result = last.get(tag);
    return index === 0 || result && result.state !== 'quota' && !(result.found > 0 && result.matched === 0);
  });
}

export type InstagramHashtagResult = {
  tag: string;
  state: 'ok' | 'partial' | 'error' | 'quota';
  pages: number;
  found: number;
  matched: number;
  inserted: number;
  checkedAt: string;
  issue?: string;
  examples: { caption: string; url: string }[];
};

export type InstagramWatchlistReport = {
  at: string;
  results: InstagramHashtagResult[];
};

export const instagramWatchlistReportKey = (projectId: number) => `instagram_hashtag_report_${projectId}`;
