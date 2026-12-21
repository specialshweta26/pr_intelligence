// Whether a video is about a brand, and what kind of video it is, from its title, tags and description and the
// brand's own setup. Plain rules with a written reason, no AI: YouTube data may not be turned into new metrics
// without approval, and a person can check and correct every result.

export const CATEGORIES = {
  official: 'Official brand content', direct: 'Direct brand mention', review: 'Product review', comparison: 'Product comparison',
  influencer: 'Influencer content', campaign: 'Campaign content', customer: 'Customer-made content', news: 'News and PR coverage',
  competitor: 'Competitor content', category: 'Category content', irrelevant: 'Not about the brand',
} as const;
export type Category = keyof typeof CATEGORIES;

export type BrandRules = {
  groups: { id: number; kind: string; terms: string[]; excludeTerms: string[] }[];
  excludeTerms: string[];
  contextTerms: string[];
  /** channelId → role, for channels approved for this brand. */
  channels: Map<string, string>;
};
export type VideoText = { title: string; description?: string | null; tags?: string[] | null; channelId?: string | null; channelTitle?: string | null };
export type Verdict = { relevant: boolean; category: Category; reason: string; matchedGroups: number[]; matchedTerms: string[]; needsReview: boolean };

const plain = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[‘’]/g, "'");
/** A whole-word match for Latin text ("lotto" is not in "lottoland"), a plain search for other scripts. "#" is optional. */
export function hasTerm(text: string, term: string) {
  const needle = plain(term).replace(/^#/, '').trim();
  if (!needle) return false;
  if (!/^[\x20-\x7e]+$/.test(needle)) return text.includes(needle);
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '[\\s_-]*');
  return new RegExp(`(?:^|[^a-z0-9])#?${escaped}(?:$|[^a-z0-9])`).test(text);
}

const COMPARISON = /\b(comparison|compared?|better than)\b/;
/** "Lotto vs Kappa" compares products; "IND vs SL" in a title that also names the brand is a match. The name must stand beside the "vs". */
function compares(title: string, terms: string[]) {
  if (COMPARISON.test(title)) return true;
  const sides = title.split(/\b(?:vs|versus)\b\.?/);
  return sides.some((side, i) => {
    const words = side.trim().split(/\s+/);
    return (i > 0 && terms.some((term) => hasTerm(words.slice(0, 4).join(' '), term))) || (i < sides.length - 1 && terms.some((term) => hasTerm(words.slice(-4).join(' '), term)));
  });
}
const REVIEW = /\b(review|reviewed|first impressions?|on[- ]feet|on foot|tested|test run|worth it|pros and cons|long[- ]term|after \d+ ?km|rating)\b/;
const CUSTOMER = /\b(unboxing|haul|just bought|bought my|my new|my first|shopping vlog|collection tour)\b/;
const NEWS_CHANNEL = /\b(news|times|tv|express|today|herald|chronicle|business|economic|ndtv|cnbc|moneycontrol|mint|reuters|bloomberg|ani|pti)\b/;

/** `known` is the words that tell the brand name apart from its other meanings, when the brand needs them. */
export function judge(video: VideoText, rules: BrandRules): Verdict {
  const title = plain(video.title);
  const strong = `${title} \n ${plain((video.tags ?? []).join(' \n '))}`;
  const all = `${strong} \n ${plain(video.description ?? '')}`;
  const role = video.channelId ? rules.channels.get(video.channelId) : undefined;
  const none = (reason: string, needsReview = false): Verdict => ({ relevant: false, category: 'irrelevant', reason, matchedGroups: [], matchedTerms: [], needsReview });

  const hits = rules.groups.map((group) => ({ group, strong: group.terms.filter((term) => hasTerm(strong, term)), weak: group.terms.filter((term) => hasTerm(all, term)) }))
    .filter(({ weak }) => weak.length);
  const own = hits.filter(({ group }) => group.kind !== 'competitor');
  const matchedGroups = hits.map(({ group }) => group.id);
  const matchedTerms = [...new Set(hits.flatMap(({ weak }) => weak))];

  // An approved official channel is the brand itself, whatever the title says.
  if (role === 'official') return { relevant: true, category: 'official', reason: 'Published by the brand’s own channel.', matchedGroups, matchedTerms, needsReview: false };
  if (!hits.length) return none('None of the brand’s keywords are in the title, tags or description: YouTube matched it loosely.');
  if (!own.length) return { relevant: false, category: 'competitor', reason: `Mentions ${matchedTerms.join(', ')}, not the brand.`, matchedGroups, matchedTerms, needsReview: false };

  const excluded = [...rules.excludeTerms, ...own.flatMap(({ group }) => group.excludeTerms)];
  const badTitle = excluded.find((term) => hasTerm(strong, term));
  if (badTitle) return { ...none(`The title or tags mention “${badTitle}”, which this brand excludes.`), matchedGroups, matchedTerms };
  const badText = excluded.find((term) => hasTerm(all, term));

  const found = own.flatMap(({ strong: terms }) => terms);
  const inTitle = found.length > 0;
  const terms = [...new Set(inTitle ? found : own.flatMap(({ weak }) => weak))];
  // The brand's name alone can mean something else ("lotto"): it needs a word that says which.
  const vague = rules.contextTerms.length > 0 && terms.every((term) => !rules.contextTerms.some((context) => hasTerm(plain(term), context)))
    && !rules.contextTerms.some((context) => hasTerm(all, context));
  if (vague) return { relevant: false, category: 'irrelevant', reason: `Says ${terms.join(', ')} without any word that ties it to the brand.`, matchedGroups, matchedTerms, needsReview: true };

  let category: Category = 'direct';
  if (role === 'media' || (!role && NEWS_CHANNEL.test(plain(video.channelTitle ?? '')))) category = 'news';
  else if (role === 'competitor') category = 'competitor';
  else if (own.some(({ group }) => group.kind === 'campaign')) category = 'campaign';
  else if (compares(title, terms)) category = 'comparison';
  else if (REVIEW.test(title)) category = 'review';
  else if (role === 'influencer' || role === 'creator' || role === 'reviewer' || role === 'ambassador') category = 'influencer';
  else if (CUSTOMER.test(title)) category = 'customer';
  else if (own.every(({ group }) => group.kind === 'category')) category = 'category';

  // Named only in the description, or beside an excluded word there: kept, but a person should look.
  const needsReview = !inTitle || Boolean(badText);
  const reason = `${inTitle ? 'The title or tags mention' : 'Only the description mentions'} ${terms.join(', ')}.${badText ? ` The description also mentions “${badText}”.` : ''}`;
  return { relevant: true, category, reason, matchedGroups, matchedTerms, needsReview };
}
