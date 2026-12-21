import { createHash } from 'node:crypto';

// Where a YouTube video belongs, from written rules. Two questions are kept apart and answered on their own:
// where the channel is (its declared country, or what its own page says) and which market the content is for (what
// the video's title, tags and description say). Being watchable in India is a third fact and proves neither.
// A person's name, looks or accent are never read. Scores add up evidence; they are not measured probabilities.

export const HOME = 'IN';
export const STATUSES = {
  INDIA_DECLARED: 'India, declared', INDIA_LIKELY: 'India, likely', INTERNATIONAL_DECLARED: 'International, declared', INTERNATIONAL_LIKELY: 'International, likely',
  UNKNOWN: 'Unknown', CONFLICTING_EVIDENCE: 'Conflicting evidence',
} as const;
export type GeoStatus = keyof typeof STATUSES;

/** Each video is in exactly one segment, so segments add up to the total. The first four are India-relevant. */
export const SEGMENTS = {
  declared: 'Declared Indian channels', inferred: 'Inferred Indian channels', targeting: 'International creators targeting India', aimed: 'About India, channel country unknown',
  international: 'International content', conflict: 'Conflicting evidence', unknown: 'Unknown geography',
} as const;
export type Segment = keyof typeof SEGMENTS;
export const INDIA_SEGMENTS: Segment[] = ['declared', 'inferred', 'targeting', 'aimed'];

export type Evidence = { signal: string; country: string; strength: 'strong' | 'supporting' | 'weak'; weight: number; text: string };
export type Verdict = {
  country: string | null; status: GeoStatus; score: number | null; level: 'declared' | 'high' | 'medium' | 'low' | 'none' | 'manual';
  evidence: Evidence[]; explanation: string; method: 'declared' | 'rules' | 'hybrid' | 'manual' | 'none';
};

const WEIGHTS = {
  placeTitle: 0.6, placeText: 0.4, launch: 0.6, currency: 0.5, retail: 0.5, audience: 0.45, language: 0.25, homeBrand: 0.25,
  channelPlace: 0.6, channelContact: 0.55, channelLanguage: 0.2,
};
export type GeoWeight = keyof typeof WEIGHTS;
export type CountryRule = { code: string; places: string[]; currency: string[]; retail: string[]; launch: string[]; audience: string[]; contact: string[]; languages: string[] };
export type GeoRules = {
  countries: CountryRule[]; weights: Record<GeoWeight, number>;
  /** The score a country needs, and by how much it must beat a second country that also has it. */
  likely: number; margin: number;
  /** Phrases that hold a place's name but are not one, such as shoe models. Taken out before places are read. */
  notPlaces: string[];
  /** Tags that say nothing about a video's subject. */
  ignoredTopics: string[];
  /** Ask the AI about videos the rules leave open. Also needs YouTube's approval to be recorded. */
  ai: boolean;
};

const other = (code: string, places: string, currency = '', languages = '', retail = ''): CountryRule =>
  ({ code, places: words(places), currency: words(currency), retail: words(retail), launch: [], audience: [], contact: [], languages: words(languages) });
export const words = (text: string) => [...new Set(text.split(/[\n,]+/).map((word) => word.trim()).filter(Boolean))];

export const DEFAULT_RULES: GeoRules = {
  countries: [
    { code: HOME,
      places: words('India, Indian, Indians, Bharat, Delhi, New Delhi, Mumbai, Bombay, Bengaluru, Bangalore, Hyderabad, Chennai, Kolkata, Pune, Gurugram, Gurgaon, Noida, Ahmedabad, Jaipur, Lucknow, Chandigarh, Kochi, Kerala, Maharashtra, Karnataka, Tamil Nadu, Telangana, Punjab India, Ludhiana, Indore, Surat, Goa, Uttar Pradesh, Bihar, Gujarat, Rajasthan, Ladakh, भारत, इंडिया, दिल्ली, मुंबई, 🇮🇳'),
      currency: words('₹, INR, Rs, rupees, lakh, crore, रुपये'),
      retail: words('Flipkart, Myntra, Ajio, Nykaa, Tata Cliq, Meesho, amazon.in, amzn.in, IndiaMART, Superkicks, VegNonVeg, Mainstreet Marketplace, Decathlon India, Blinkit, Zepto, in.hoka.com, one8.com'),
      launch: words('launch in India, launched in India, launches in India, India launch, price in India, available in India, coming to India, now in India, Make in India, made in India, India exclusive'),
      audience: words('Indian market, Indian buyers, Indian consumers, Indian runners, Indian audience, Indian customers, for Indians, Indian feet, Indian roads, all over India, pan India, Cash on delivery all India'),
      contact: words('+91, .in/, .co.in'),
      languages: words('hi, kn, te, ta, mr, gu, ml, or, as, pa') },
    other('US', 'United States, USA, U.S., New York, NYC, Los Angeles, California, Boston, Chicago, Texas, Florida, San Francisco, Seattle, Colorado, 🇺🇸', 'USD, US$', '', 'Walmart, Best Buy, Foot Locker, Zappos'),
    other('GB', 'United Kingdom, UK, London, England, Scotland, Britain, Manchester, 🇬🇧', '£, GBP', '', 'amazon.co.uk, Sports Direct, JD Sports'),
    other('PK', 'Pakistan, Karachi, Lahore, Islamabad, Rawalpindi, Faisalabad, Peshawar, 🇵🇰', 'PKR', 'ur', 'Daraz.pk'),
    other('BD', 'Bangladesh, Dhaka, Chittagong, 🇧🇩', '৳, BDT, taka'), other('LK', 'Sri Lanka, Colombo, 🇱🇰', 'LKR', 'si'), other('NP', 'Nepal, Kathmandu, 🇳🇵', 'NPR', 'ne'),
    other('AE', 'UAE, United Arab Emirates, Dubai, Abu Dhabi, 🇦🇪', 'AED', '', 'noon.com'), other('SA', 'Saudi Arabia, Riyadh, Jeddah, 🇸🇦', 'SAR'),
    other('AU', 'Australia, Sydney, Melbourne, Brisbane, 🇦🇺', 'AUD'), other('NZ', 'New Zealand, Auckland, 🇳🇿', 'NZD'), other('CA', 'Canada, Toronto, Vancouver, 🇨🇦', 'CAD'),
    other('CN', 'China, Shanghai, Beijing, 🇨🇳', 'RMB, CNY'), other('JP', 'Japan, Tokyo, Osaka, 日本, 🇯🇵', 'JPY, 円', 'ja', 'amazon.co.jp, 楽天'), other('KR', 'South Korea, Seoul, 🇰🇷', 'KRW, ₩', 'ko'),
    other('TH', 'Thailand, Bangkok, 🇹🇭', 'THB, ฿, บาท', 'th'), other('ID', 'Indonesia, Jakarta, 🇮🇩', 'IDR, Rp', 'id', 'Tokopedia'), other('MY', 'Malaysia, Kuala Lumpur, 🇲🇾', 'MYR'), other('SG', 'Singapore, 🇸🇬', 'SGD'),
    other('PH', 'Philippines, Manila, 🇵🇭', 'PHP, ₱', 'tl, fil'), other('VN', 'Vietnam, Hanoi, Ho Chi Minh, 🇻🇳', 'VND, ₫', 'vi'),
    other('FR', 'France, Paris, Chamonix, 🇫🇷'), other('DE', 'Germany, Berlin, Munich, 🇩🇪'), other('IT', 'Italy, Italia, Milan, Milano, 🇮🇹', '', 'it'), other('ES', 'Spain, España, Barcelona, Madrid, 🇪🇸'),
    other('BR', 'Brazil, Brasil, São Paulo, Rio de Janeiro, 🇧🇷', 'R$'), other('MX', 'Mexico, México, 🇲🇽', 'MXN'), other('TR', 'Turkey, Türkiye, Istanbul, 🇹🇷', '₺', 'tr'), other('ZA', 'South Africa, Cape Town, Johannesburg, 🇿🇦', 'ZAR'),
  ],
  weights: { ...WEIGHTS }, likely: 0.55, margin: 0.2,
  notPlaces: words('Sky Tokyo, Edge Tokyo, Sky Paris, Edge Paris, Adizero Boston, Boston 10, Boston 11, Boston 12, Boston 13, Indian Ocean, Indian Wells, Indian Summer, Indian Creek, plaster of paris'),
  ignoredTopics: words('shorts, short, viral, viralshorts, viralvideo, trending, trendingshorts, fyp, foryou, foryoupage, youtube, youtubeshorts, ytshorts, shortsfeed, shortvideo, video, videos, reels, reel, explore, explorepage, subscribe, like, share, instagram, new, 2025, 2026'),
  ai: false,
};

/** Rules saved by an admin. Whatever is missing or out of range keeps its default. */
export function cleanRules(raw: unknown): GeoRules {
  const given = (raw ?? {}) as Partial<GeoRules>;
  const d = DEFAULT_RULES;
  const share = (value: unknown, fallback: number) => typeof value === 'number' && value >= 0 && value <= 0.95 ? value : fallback;
  const list = (value: unknown) => Array.isArray(value) ? [...new Set(value.map((word) => String(word).trim().slice(0, 80)).filter(Boolean))].slice(0, 300) : [];
  const countries = (Array.isArray(given.countries) ? given.countries : d.countries).filter(({ code }) => /^[A-Z]{2}$/.test(code)).map((c) => ({
    code: c.code, places: list(c.places), currency: list(c.currency), retail: list(c.retail), launch: list(c.launch), audience: list(c.audience), contact: list(c.contact), languages: list(c.languages) }));
  if (!countries.some(({ code }) => code === HOME)) countries.unshift(d.countries[0]);
  return {
    countries, likely: Math.max(0.3, share(given.likely, d.likely)), margin: share(given.margin, d.margin), notPlaces: Array.isArray(given.notPlaces) ? list(given.notPlaces) : d.notPlaces, ignoredTopics: Array.isArray(given.ignoredTopics) ? list(given.ignoredTopics) : d.ignoredTopics, ai: given.ai === true,
    weights: Object.fromEntries((Object.keys(WEIGHTS) as GeoWeight[]).map((key) => [key, share(given.weights?.[key], d.weights[key])])) as GeoRules['weights'],
  };
}

/** Changes whenever the engine or anything that decides a result does, so older results are worked out again. */
export const rulesVersion = ({ countries, weights, likely, margin, notPlaces }: GeoRules) =>
  `v1-${createHash('sha256').update(JSON.stringify([countries, weights, likely, margin, notPlaces])).digest('hex').slice(0, 8)}`;

// ---- reading text ----

type Compiled = { code: string; places: RegExp | null; currency: RegExp | null; retail: RegExp | null; launch: RegExp | null; audience: RegExp | null; contact: RegExp | null; languages: Set<string> };
const escape = (term: string) => term.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '[\\s_-]*');
/** Whole words for Latin letters, "#newdelhi" included; other scripts and symbols are found anywhere. */
function matcher(terms: string[], money = false) {
  if (!terms.length) return null;
  const parts = terms.toSorted((a, b) => b.length - a.length).map((term) => {
    const text = escape(term);
    // "Rs" and "Rp" are only prices beside a number, and so is any currency code.
    if (money && /^[a-z$]+$/i.test(term)) return term.length > 4 ? `(?<![a-z])${text}(?![a-z])` : `(?<![a-z])${text}\\.?\\s?\\d|\\d\\s?${text}(?![a-z])`;
    return /^[a-z0-9]/i.test(term) ? `(?<![a-z0-9])${text}${/[a-z0-9]$/i.test(term) ? '(?![a-z0-9])' : ''}` : text;
  });
  return new RegExp(parts.join('|'), 'gu');
}
const cache = new WeakMap<GeoRules, Compiled[]>();
function compiled(rules: GeoRules) {
  let value = cache.get(rules);
  if (!value) cache.set(rules, value = rules.countries.map((c) => ({
    code: c.code, places: matcher(c.places), currency: matcher(c.currency, true), retail: matcher(c.retail), launch: matcher(c.launch), audience: matcher(c.audience), contact: matcher(c.contact), languages: new Set(c.languages),
  })));
  return value;
}
const found = (pattern: RegExp | null, text: string) => pattern && text ? [...new Set([...text.matchAll(pattern)].map(([hit]) => hit.trim()))].slice(0, 5) : [];
const plain = (text: string | null | undefined) => (text ?? '').normalize('NFC').toLowerCase();
/** "India vs Australia" is a fixture, not a market. The names on both sides are taken out. */
const placeText = (text: string, rules: GeoRules) => (rules.notPlaces.length ? text.replace(matcher(rules.notPlaces)!, ' ') : text).replace(/[\p{L}]+(?:\s+women)?\s+(?:vs?|versus)\b\.?\s+[\p{L}]+(?:\s+(?:africa|zealand|lanka|kingdom|states))?/gu, ' ');
const quoted = (hits: string[]) => hits.map((hit) => `“${hit}”`).join(', ');

/** Several signs strengthen each other but never reach certainty. */
const combine = (evidence: Evidence[]) => Math.round(1000 * (1 - evidence.reduce((left, { weight }) => left * (1 - weight), 1))) / 1000;
const levelOf = (score: number): Verdict['level'] => score >= 0.8 ? 'high' : score >= 0.65 ? 'medium' : 'low';
export const nameOf = (() => { const names = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'code' }); return (code: string | null) => { try { return code ? names.of(code) ?? code : 'Unknown'; } catch { return code ?? 'Unknown'; } }; })();

function decide(evidence: Evidence[], rules: Pick<GeoRules, 'likely' | 'margin'>, what: string): Verdict {
  const scores = [...Map.groupBy(evidence, ({ country }) => country)].map(([country, list]) => ({ country, score: combine(list) })).toSorted((a, b) => b.score - a.score);
  const [best, next] = scores;
  const base = { evidence, method: 'rules' as const };
  if (!best) return { country: null, status: 'UNKNOWN', score: null, level: 'none', evidence, explanation: `Nothing says which country ${what}.`, method: 'none' };
  if (best.score < rules.likely) return { ...base, country: null, status: 'UNKNOWN', score: best.score, level: 'none', explanation: `Some signs of ${nameOf(best.country)}, but too weak to say which country ${what}.` };
  if (next && next.score >= rules.likely && best.score - next.score < rules.margin) {
    return { ...base, country: null, status: 'CONFLICTING_EVIDENCE', score: best.score, level: 'none', explanation: `Signs of both ${nameOf(best.country)} and ${nameOf(next.country)}, too close to choose.` };
  }
  return { ...base, country: best.country, status: best.country === HOME ? 'INDIA_LIKELY' : 'INTERNATIONAL_LIKELY', score: best.score, level: levelOf(best.score),
    explanation: `${evidence.filter(({ country }) => country === best.country).length === 1 ? 'One sign points' : 'Several signs point'} to ${nameOf(best.country)}${next ? `, more than to ${nameOf(next.country)}` : ''}.` };
}

export type ChannelText = { title?: string | null; description?: string | null; keywords?: string | null; country?: string | null; defaultLanguage?: string | null };
/** Where the channel is. A declared country is the channel's own word: strong, but not checked by YouTube. */
export function classifyChannel(channel: ChannelText, rules: GeoRules): Verdict {
  const w = rules.weights;
  const text = `${plain(channel.title)} \n ${plain(channel.description)} \n ${plain(channel.keywords)}`;
  const where = placeText(text, rules);
  const evidence: Evidence[] = [];
  for (const c of compiled(rules)) {
    const add = (signal: string, weight: number, strength: Evidence['strength'], what: string) => evidence.push({ signal, country: c.code, weight, strength, text: what });
    const places = found(c.places, where), contact = found(c.contact, text), money = found(c.currency, text);
    if (places.length) add('place', w.channelPlace, 'strong', `The channel’s own page names ${quoted(places)}`);
    if (contact.length) add('contact', w.channelContact, 'supporting', `A contact or web address with ${quoted(contact)}`);
    if (money.length) add('currency', w.currency / 2, 'supporting', `Prices with ${quoted(money)}`);
    if (channel.defaultLanguage && c.languages.has(channel.defaultLanguage.slice(0, 2).toLowerCase())) add('language', w.channelLanguage, 'weak', `The channel’s language is set to ${channel.defaultLanguage}`);
  }
  const worked = decide(evidence, rules, 'the channel is in');
  const declared = channel.country?.toUpperCase();
  if (!declared) return worked;
  const own: Evidence = { signal: 'declared', country: declared, strength: 'strong', weight: 1, text: `The channel states ${nameOf(declared)} as its country` };
  // Only plain signs of somewhere else, with none for the declared country, put its own word in doubt.
  if (worked.country && worked.country !== declared && (worked.score ?? 0) >= 0.75 && !evidence.some(({ country }) => country === declared)) {
    return { ...worked, country: null, status: 'CONFLICTING_EVIDENCE', level: 'none', evidence: [own, ...evidence], explanation: `The channel states ${nameOf(declared)}, but its own page points to ${nameOf(worked.country)}.` };
  }
  return { country: declared, status: declared === HOME ? 'INDIA_DECLARED' : 'INTERNATIONAL_DECLARED', score: null, level: 'declared', evidence: [own, ...evidence], explanation: `The channel states ${nameOf(declared)} as its country. YouTube does not check this.`, method: 'declared' };
}

export type VideoText = { title: string; description?: string | null; tags?: string[] | null; defaultLanguage?: string | null; audioLanguage?: string | null };
/** Which market the content is for, from the video alone: the channel's country is not used here. `homeBrands` are brands set as Indian. */
export function classifyMarket(video: VideoText, rules: GeoRules, homeBrands: string[] = []): Verdict {
  const w = rules.weights;
  const head = `${plain(video.title)} \n ${plain((video.tags ?? []).join(' \n '))}`, body = plain(video.description);
  const [headPlaces, bodyPlaces] = [placeText(head, rules), placeText(body, rules)];
  const language = (video.audioLanguage ?? video.defaultLanguage)?.slice(0, 3).toLowerCase().replace(/-.*/, '');
  const evidence: Evidence[] = [];
  for (const c of compiled(rules)) {
    const add = (signal: string, weight: number, strength: Evidence['strength'], what: string) => evidence.push({ signal, country: c.code, weight, strength, text: what });
    const all = `${head} \n ${body}`;
    const top = found(c.places, headPlaces), below = found(c.places, bodyPlaces);
    if (top.length) add('place', w.placeTitle, 'supporting', `The title or tags name ${quoted(top)}`);
    else if (below.length) add('place', w.placeText, 'supporting', `The description names ${quoted(below)}`);
    const launch = found(c.launch, all), money = found(c.currency, all), retail = found(c.retail, all), audience = found(c.audience, all);
    if (launch.length) add('launch', w.launch, 'supporting', `A launch, price or product for the market: ${quoted(launch)}`);
    if (money.length) add('currency', w.currency, 'supporting', `A price: ${quoted(money)}`);
    if (retail.length) add('retail', w.retail, 'supporting', `Shops of that market: ${quoted(retail)}`);
    if (audience.length) add('audience', w.audience, 'supporting', `Speaks to its buyers: ${quoted(audience)}`);
    if (language && c.languages.has(language)) add('language', w.language, 'weak', `Language: ${language}. Weak on its own`);
  }
  if (homeBrands.length) evidence.push({ signal: 'homeBrand', country: HOME, weight: w.homeBrand, strength: 'weak', text: `About ${homeBrands.join(' and ')}, set up here as an Indian brand. Weak on its own` });
  return decide(evidence, rules, 'the video is for');
}

/** What an AI answer adds when the rules could not say. Its quotes were already checked against the video's text. */
export type AiAnswer = { country: string | null; score: number; quotes: string[]; model: string; textHash: string; at: string };
export function withAi(rules: Verdict, answer: AiAnswer | null, textHash: string): Verdict {
  if (!answer?.country || answer.textHash !== textHash || !['UNKNOWN', 'CONFLICTING_EVIDENCE'].includes(rules.status)) return rules;
  const score = Math.min(0.75, answer.score);
  return { country: answer.country, status: answer.country === HOME ? 'INDIA_LIKELY' : 'INTERNATIONAL_LIKELY', score, level: levelOf(score), method: 'hybrid',
    evidence: [...rules.evidence, { signal: 'ai', country: answer.country, strength: 'supporting', weight: score, text: `AI (${answer.model}) read ${quoted(answer.quotes)}` }],
    explanation: `The rules could not say. An AI read the text as aimed at ${nameOf(answer.country)}; its score is a rough guide, not a measured probability.` };
}

// ---- segments ----

const india = (status: GeoStatus) => status === 'INDIA_DECLARED' || status === 'INDIA_LIKELY';
const abroad = (status: GeoStatus) => status === 'INTERNATIONAL_DECLARED' || status === 'INTERNATIONAL_LIKELY';
type Side = { status: GeoStatus; country: string | null; manual?: boolean };

/** One place for each video. A person's word on the market comes first; then the channel's country, then the content. */
export function segmentOf(creator: Side, market: Side): Segment {
  if (market.manual && abroad(market.status)) return 'international';
  if (creator.status === 'INDIA_DECLARED') return 'declared';
  if (creator.status === 'INDIA_LIKELY') return 'inferred';
  if (india(market.status) && abroad(creator.status)) return 'targeting';
  if (creator.status === 'CONFLICTING_EVIDENCE' && !market.manual) return 'conflict';
  if (india(market.status)) return 'aimed';
  if (market.status === 'CONFLICTING_EVIDENCE') return 'conflict';
  return abroad(market.status) || abroad(creator.status) ? 'international' : 'unknown';
}

/** The segment as `code:how`, the form every other page's market filter reads (lib/markets). */
export function placedOf(segment: Segment, creator: Side, market: Side) {
  if (market.manual && segment === 'aimed') return 'in:manual';
  if (segment === 'declared') return 'in:channel';
  if (segment === 'inferred' || segment === 'targeting' || segment === 'aimed') return `in:${segment}`;
  if (segment === 'conflict') return 'conflict:';
  if (segment === 'unknown') return market.manual ? 'unknown:manual' : 'unknown:checked';
  const code = (abroad(market.status) ? market.country : creator.country)?.toLowerCase() ?? 'other';
  return `${code}:${market.manual ? 'manual' : abroad(market.status) ? 'inferred' : creator.status === 'INTERNATIONAL_DECLARED' ? 'channel' : 'inferred'}`;
}

/** YouTube's own answer for one country: null when it has not been asked. */
export const availableIn = (country: string, video: { regionAllowed: string[] | null; regionBlocked: string[] | null; statusReadAt: Date | null }) =>
  !video.statusReadAt ? null : video.regionAllowed ? video.regionAllowed.includes(country) : !(video.regionBlocked ?? []).includes(country);

/** The country of a recording place the uploader wrote down. Coordinates are kept but not turned into a country. */
export function recordingCountry(description: string | null, rules: GeoRules) {
  const text = plain(description);
  return compiled(rules).find(({ places }) => found(places, text).length)?.code ?? null;
}
