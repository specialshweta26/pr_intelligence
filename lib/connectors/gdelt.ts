import { booleanQuery, type Connector, type RawMention } from './types';
import { truncate } from './util';

// GDELT usa nomi di lingua per esteso; mappa dei più comuni verso ISO 639-1.
const LANG_MAP: Record<string, string> = {
  italian: 'it', english: 'en', spanish: 'es', french: 'fr', german: 'de',
  portuguese: 'pt', dutch: 'nl', polish: 'pl', russian: 'ru', arabic: 'ar',
  chinese: 'zh', japanese: 'ja', korean: 'ko', turkish: 'tr', romanian: 'ro',
  hungarian: 'hu', czech: 'cs', greek: 'el', swedish: 'sv', danish: 'da',
  finnish: 'fi', norwegian: 'no', ukrainian: 'uk', hebrew: 'he', hindi: 'hi',
  indonesian: 'id', vietnamese: 'vi', thai: 'th', slovak: 'sk', bulgarian: 'bg',
  croatian: 'hr', serbian: 'sr', catalan: 'ca', slovenian: 'sl',
};

// GDELT filtra per paese con codici FIPS, che differiscono dall'ISO per alcuni stati.
const FIPS: Record<string, string> = {
  IT: 'IT', US: 'US', GB: 'UK', FR: 'FR', DE: 'GM', ES: 'SP', BR: 'BR',
  MX: 'MX', CA: 'CA', AU: 'AS', IN: 'IN', NL: 'NL', PL: 'PL', JP: 'JA',
};

type GdeltArticle = {
  url: string; title: string; seendate: string; domain: string;
  language: string; sourcecountry: string;
};

const RATE_ERROR = 'GDELT is rate limited (HTTP 429). Agilitas Brand Intelligence will try again after the cooldown.';
const WAIT_BETWEEN_REQUESTS_MS = 6000;
let nextRequestAt = 0;
let rateLimitedUntil = 0;
let requestQueue = Promise.resolve();

export type GdeltTransport = (url: string) => Promise<{ status: number; retryAfter: string | null; text: string }>;

const fetchTransport: GdeltTransport = async (url) => {
  const response = await fetch(url, {
    headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15000), cache: 'no-store',
  });
  return { status: response.status, retryAfter: response.headers.get('retry-after'), text: await response.text() };
};

function retryAfterMs(header: string | null) {
  if (!header) return 12_000;
  if (/^\d+$/.test(header)) return Math.max(WAIT_BETWEEN_REQUESTS_MS, Number(header) * 1000);
  const deadline = Date.parse(header);
  return Number.isFinite(deadline) ? Math.max(WAIT_BETWEEN_REQUESTS_MS, deadline - Date.now()) : 12_000;
}

async function fetchGdelt(url: string, transport: GdeltTransport, retry = true): Promise<{ articles?: GdeltArticle[] }> {
  if (Date.now() < rateLimitedUntil) throw new Error(RATE_ERROR);
  const wait = nextRequestAt - Date.now();
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));

  let response: Awaited<ReturnType<GdeltTransport>>;
  try {
    response = await transport(url);
  } catch (error) {
    nextRequestAt = Date.now() + WAIT_BETWEEN_REQUESTS_MS;
    const cause = error instanceof Error ? error.cause as { code?: string } | undefined : undefined;
    const timedOut = (error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name))
      || cause?.code === 'UND_ERR_CONNECT_TIMEOUT';
    const reason = timedOut ? 'timed out' : 'could not connect';
    throw new Error(`GDELT request ${reason}.`);
  }

  const { status, retryAfter, text } = response;
  nextRequestAt = Date.now() + WAIT_BETWEEN_REQUESTS_MS;
  if (status === 429 || /please limit requests/i.test(text.slice(0, 180))) {
    const delay = retryAfterMs(retryAfter);
    if (retry && delay <= 15000) {
      nextRequestAt = Date.now() + delay;
      return fetchGdelt(url, transport, false);
    }
    rateLimitedUntil = Date.now() + Math.max(delay, 30000);
    throw new Error(RATE_ERROR);
  }
  if (status !== 200) throw new Error(`GDELT returned HTTP ${status}.`);
  let data: { articles?: GdeltArticle[] };
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('GDELT returned a non-JSON article response.');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data) || (data.articles && !Array.isArray(data.articles))) {
    throw new Error('GDELT returned an invalid article response.');
  }
  return data;
}

function queuedSearch(url: string, transport: GdeltTransport) {
  const request = requestQueue.then(() => fetchGdelt(url, transport));
  requestQueue = request.then(() => {}, () => {});
  return request;
}

function parseSeenDate(s: string): Date {
  // Formato: 20260701T063000Z
  const m = s?.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  if (!m) return new Date(Number.NaN);
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
}

export const createGdeltConnector = (transport = fetchTransport): Connector => ({
  id: 'gdelt',
  label: 'GDELT (worldwide news)',
  tier: 'free',
  enabled: () => true,
  async fetchMentions(q) {
    let query = booleanQuery({ ...q, anyTerms: q.anyTerms.slice(0, 6) });
    if (!query) return [];
    const countries = q.countries.map((c) => FIPS[c.toUpperCase()]).filter(Boolean);
    if (countries.length === 1) query += ` sourcecountry:${countries[0]}`;
    else if (countries.length > 1) query += ` (${countries.map((c) => `sourcecountry:${c}`).join(' OR ')})`;
    const url = `https://api.gdeltproject.org/api/v2/doc/doc?query=${encodeURIComponent(query)}&mode=artlist&format=json&maxrecords=75&sort=datedesc&timespan=${q.since ? Math.min(90, Math.max(1, Math.ceil((Date.now() - q.since.getTime()) / 86_400_000))) : 3}d`;
    const data = await queuedSearch(url, transport);
    return (data.articles ?? []).map((a) => ({
      source: 'gdelt',
      externalId: a.url,
      url: a.url,
      title: truncate(a.title ?? '', 300),
      content: truncate(a.title ?? '', 300),
      // GDELT dice da che paese viene la testata: è l'unica fonte che lo
      // dichiara, e finora lo stavamo buttando via.
      country: a.sourcecountry,
      author: a.domain,
      community: a.domain,
      publishedAt: parseSeenDate(a.seendate),
      // Lingue non mappate: lasciamo vuoto, ci penserà l'analisi Claude
      language: LANG_MAP[a.language?.toLowerCase()],
    } satisfies RawMention)).filter((m) => m.title);
  },
});

export const gdelt = createGdeltConnector();
