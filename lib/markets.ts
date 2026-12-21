import { sql, type SQL } from 'drizzle-orm';
import { countryName } from '@/lib/country-codes';
import { mentions } from '@/lib/db/schema';
import { geographyChoices } from '@/lib/geography-choices';

/** The market the company compares against the rest of the world. */
export const homeMarket = 'in';

export const marketBases = { text: 'Named in the text', publisher: 'From the publisher or author', language: 'From an Indian language',
  assumed: 'Indian brand, no sign of another country', manual: 'Corrected by hand',
  // YouTube, where the channel and the content are judged apart (lib/youtube/geography).
  channel: 'Stated by the YouTube channel', inferred: 'Worked out from the YouTube channel or video', targeting: 'International YouTube channel, content for India',
  aimed: 'YouTube video for India, channel country unknown', checked: 'Checked, too little evidence' } as const;
export type MarketBasis = keyof typeof marketBases;

/** How a brand treats markets: no default, only items with a sign of India, or an Indian brand whose unplaced items count as India. */
export const marketModes = {
  all: 'Show every country',
  strict: 'India only: items need a sign of India (international brands)',
  home: 'India only: count an item unless it points to another country (Indian brands)',
} as const;
export type MarketMode = keyof typeof marketModes;
export const marketMode = (value: unknown): MarketMode => value === 'strict' || value === 'home' ? value : 'all';
/** The market a page opens on when nobody picked one. */
export const defaultMarket = (mode: unknown) => marketMode(mode) === 'all' ? undefined : homeMarket;

/**
 * Words that place an item in a market. India is checked first. Each pattern must mean the same in
 * JavaScript and in Postgres, so it uses only \b, \w, groups and lookahead.
 */
const places: [string, string][] = [
  [homeMarket, String.raw`\bindia(?!na)|india\b|\bindian(?!apolis| wells| ocean| summer| creek)s?\b|\bbharat\b|\b(?:new )?delhi|\bmumbai|\bbombay\b|\bbengaluru|\bbangalore|\bhyderabad|\bchennai|\bkolkata|\bpune\b|\bgurugram|\bgurgaon|\bnoida\b|\bahmedabad|\bjaipur|\blucknow\b|\bchandigarh|\bkochi\b|\bkerala\b|\bmaharashtra|\bkarnataka|\btamil nadu|\bludhiana\b|₹|\binr ?\d|\brs\.? ?\d|\d ?(?:crore|lakh)\b|\bagilitas\b`],
  ['gb', String.raw`\bunited kingdom\b|\bu\.k\.|\buk\b|\blondon\b|\bengland\b|\bscotland\b|\bbritain\b|\bmanchester\b`],
  ['us', String.raw`\bunited states\b|\bu\.s\.|\busa\b|\bnew york\b|\blos angeles\b|\bcalifornia\b|\bboston\b|\bchicago\b|\btexas\b|\bflorida\b|\bsan francisco\b|\bseattle\b|\bcolorado\b`],
  ['cn', String.raw`\bchina\b|\bchinese\b|\bshanghai\b|\bbeijing\b`],
  ['jp', String.raw`\bjapan(?:ese)?\b|\btokyo\b`],
  ['au', String.raw`\baustralian?\b|\bsydney\b|\bmelbourne\b`],
  ['ca', String.raw`\bcanad(?:a|ian)\b|\btoronto\b|\bvancouver\b`],
  ['ae', String.raw`\buae\b|\bunited arab emirates\b|\bdubai\b|\babu dhabi\b`],
  ['fr', String.raw`\bfrance\b|\bparis\b|\bchamonix\b|\butmb mont[- ]blanc\b`],
  ['de', String.raw`\bgermany\b|\bberlin\b|\bmunich\b`],
  ['it', String.raw`\bitaly\b|\bmilan\b|\brome\b`],
  ['es', String.raw`\bspain\b|\bbarcelona\b|\bmadrid\b|\bval d.aran\b`],
  ['sg', String.raw`\bsingapore\b`],
  ['ph', String.raw`\bphilippines?\b|\bmanila\b`],
  ['id', String.raw`\bindonesian?\b|\bjakarta\b`],
  ['my', String.raw`\bmalaysian?\b|\bkuala lumpur\b`],
  ['kr', String.raw`\bsouth korean?\b|\bseoul\b`],
  ['nz', String.raw`\bnew zealand\b`],
  ['za', String.raw`\bsouth africa\b|\bcape town\b|\bjohannesburg\b`],
];

/** Outlets and channels whose home market is known from their name or address. */
const publishers: [string, string][] = [
  [homeMarket, String.raw`india(?!na)|\bbharat\b|economic ?times|live ?mint|\bmint\b|moneycontrol|\bndtv\b|storyboard18|news18|cnbc-?tv18|firstpost|adgully|afaqs|impact magazine|exchange4media|\be4m\b|deccan (?:herald|chronicle)|hindustan times|\bthe hindu\b|business ?line\b|business standard|\bbw ?businessworld|rediff|manifest-media|passionate in marketing|yourstory|\binc42\b|entrackr|startupchai|\bthe quint\b|scroll\.in|zee (?:news|business)|\bdna\b|dainik|jagran|amar ujala|mathrubhumi|manorama|medianama|campaign india|\bet (?:digital|front row|now|retail|brandequity)|sportstar|sportskeeda|crictracker|cricbuzz|eventfaqs|retail4growth|apparel resources|fibre2fashion|social samosa|medianews4u|bestmediainfo|newsbytes|flipitmoney|nextbigwhat|daily excelsior|press trust|\bpti\b|\bet online\b|\bbw (?:people|disrupt|marketing)|ifab media|dailyhunt|tracxn|mediabrief|\bopen magazine\b|cricket times|sportsyaari|\.in(?:/|$)`],
  ['gb', String.raw`express and star|the guardian|the independent|\bbbc\b|daily mail|evening standard|nottingham ?post|trail & kale|\bdazed\b|hartlepool mail|lancashire evening post|shropshire star|teesside live|it.?s nice that|\.uk(?:/|$)`],
  ['us', String.raw`\bal\.com|masslive|oregonlive|\bnj\.com|cleveland\.com|usa today|washington post|new york (?:times|post)|los angeles times|mlive\.com|pennlive|\byahoo\b|\bcnn\b|\bwwd\b|footwear news|gear patrol|hypebeast|sneaker news|eatingwell|runtothefinish|runrepeat|road trail run|better trail|believe in the run|doctors of running|marathon handbook|runner.?s world|women.?s (?:health|running)|\bmen.?s (?:health|journal)|^prevention\b|travel \+ leisure|marie claire|real simple|\bpeople\.com|\besquire\b|\bgq\b|investopedia|business insider|gearlab|rtings|the gadgeteer|about nike|tom.?s guide|\bvogue\b|who what wear|fast company|\bcnet\b|digiday|statesman journal|shreveport times|desert sun|citizen times|daily tribune|new mexico lobos`],
  ['de', String.raw`highsnobiety`],
  ['pt', String.raw`world footwear`],
  ['ae', String.raw`khaleej times|gulf news|middle east`],
  ['ph', String.raw`\.ph\b|philippine`],
];

const indianLanguages = ['hi', 'kn', 'te', 'ta', 'mr', 'gu', 'ml', 'pa', 'or', 'as'];
/** Lemmy and Mastodon countries come from the server’s web address, which says nothing about the author. */
const serverAddressSources = ['lemmy', 'mastodon'];

const literal = (value: string) => `'${value.replace(/'/g, "''")}'`;
const postgres = (pattern: string) => literal(pattern.replace(/\\b/g, String.raw`\y`));
/** Read headlines without the outlet name that aggregators append to them. */
const withoutOutlet = (column: string) => `replace(coalesce(${column}, ''), coalesce(nullif(trim(community), ''), chr(1)), ' ')`;

/**
 * Market and how it was found, as `in:text`, over the columns of `mentions`. An item with no sign
 * of a market is `unknown:`. Postgres keeps the result in a generated column, so it is plain text
 * with no parameters and uses only immutable functions.
 */
export const placedExpression = (() => {
  const matches = (value: string, entries: [string, string][], basis: MarketBasis) => entries.map(([code, pattern]) =>
    `when ${value} ~* ${postgres(pattern)} then '${code}:${basis}'`);
  const list = (values: string[]) => values.map(literal).join(', ');
  return `case ${[
    ...matches(withoutOutlet('title'), places, 'text'), ...matches(withoutOutlet('left(content, 650)'), places, 'text'),
    ...matches("trim(coalesce(trim(community), '') || ' ' || coalesce(trim(author), ''))", publishers, 'publisher'),
  ].join(' ')}
    when nullif(country, '') is not null and source not in (${list(serverAddressSources)}) then lower(country) || ':publisher'
    when lower(language) in (${list(indianLanguages)}) then '${homeMarket}:language'
    else 'unknown:' end`;
})();

/**
 * The market of a mention for one brand: a correction by hand, then a YouTube video's own geography, then the rules,
 * then the brand's default. A YouTube video that was checked and stays unknown is not assumed to be Indian.
 */
export function placedSql(mode: unknown): SQL {
  const placed = sql`case when ${mentions.marketOverride} is not null then ${mentions.marketOverride} || ':manual' when ${mentions.source} = 'youtube'
    then coalesce((select geo.placed from youtube_video_geography geo where geo.video_id = ${mentions.externalId}), ${mentions.placed}) else ${mentions.placed} end`;
  return marketMode(mode) === 'home' ? sql`coalesce(nullif(${placed}, 'unknown:'), ${sql.raw(`'${homeMarket}:assumed'`)})` : placed;
}

/** The same for comments on owned accounts. `homeAccounts` are the accounts that speak for the home market. */
export function placedAudienceSql(account: SQL, homeAccounts: string[], mode: unknown): SQL {
  if (marketMode(mode) === 'home') return sql.raw(`'${homeMarket}:assumed'`);
  return homeAccounts.length ? sql`case when ${account} in (${sql.join(homeAccounts.map((id) => sql`${id}`), sql`, `)})
    then ${sql.raw(`'${homeMarket}:publisher'`)} else 'unknown:' end` : sql.raw(`'unknown:'`);
}

/** Parts of India, by who published. Other sources than YouTube belong to one when their publisher or language placed them. */
const homeParts: Record<string, string[]> = { declared: ['channel', 'publisher'], inferred: ['inferred', 'language'], targeting: ['targeting'], aimed: ['aimed', 'text', 'assumed', 'manual'] };
/** Limits expressions that hold a market code and how it was found. `all` and an empty choice keep everything. */
export function marketWhere(market: SQL, basis: SQL, choice: string | undefined): SQL | undefined {
  if (!choice || choice === 'all') return undefined;
  if (Object.hasOwn(homeParts, choice)) return sql`(${market} = ${homeMarket} and ${basis} in (${sql.join(homeParts[choice].map((part) => sql`${part}`), sql`, `)}))`;
  return choice === 'other' ? sql`${market} not in (${homeMarket}, 'unknown', 'conflict')` : sql`${market} = ${choice}`;
}
/** The same limit on `mentions`, for a brand whose mode is known. */
export const placedWhere = (mode: unknown, choice: string | undefined) => marketWhere(sql`split_part(${placedSql(mode)}, ':', 1)`, sql`split_part(${placedSql(mode)}, ':', 2)`, choice);

const js = (entries: [string, string][]) => entries.map(([code, pattern]) => [code, new RegExp(pattern, 'i')] as const);
const placePatterns = js(places);
const publisherPatterns = js(publishers);

/** The same rules for one item, so they can be tested without a database. */
export function marketOf(item: { platform: string; title?: string | null; body?: string | null; community?: string | null; author?: string | null; country?: string | null; language?: string | null }) {
  const outlet = item.community?.trim();
  const strip = (value?: string | null) => outlet ? (value ?? '').replaceAll(outlet, ' ') : value ?? '';
  const find = (value: string, patterns: typeof placePatterns) => patterns.find(([, pattern]) => pattern.test(value))?.[0];
  const named = find(strip(item.title), placePatterns) ?? find(strip(item.body?.slice(0, 650)), placePatterns);
  if (named) return `${named}:text`;
  const publisher = find(`${outlet ?? ''} ${item.author?.trim() ?? ''}`.trim(), publisherPatterns)
    ?? (item.country && !serverAddressSources.includes(item.platform) ? item.country : undefined);
  if (publisher) return `${publisher}:publisher`;
  return item.language && indianLanguages.includes(item.language) ? `${homeMarket}:language` : 'unknown:';
}

/** A handle such as @hoka_ind or @brand.india speaks for the home market. */
export const isHomeHandle = (username: string | null | undefined) => /(?:[._](?:ind|in)|india)$/i.test(username ?? '');

export type MarketRegion = typeof homeMarket | 'other' | 'unknown' | 'conflict';
export const marketRegion = (market: string | null): MarketRegion => market === homeMarket || market === 'conflict' ? market : !market || market === 'unknown' ? 'unknown' : 'other';
export const marketLabel = (market: string) => market === 'all' ? 'All markets' : market === 'unknown' ? 'Unconfirmed' : market === 'other' ? 'Other countries' : market === 'conflict' ? 'Conflicting evidence'
  : Object.hasOwn(homeParts, market) ? geographyChoices[market as keyof typeof geographyChoices] : countryName(market);

const languages = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'code' });
export function languageLabel(code: string) {
  if (code === 'unknown') return 'Not detected';
  try { return languages.of(code) ?? code; } catch { return code; }
}
