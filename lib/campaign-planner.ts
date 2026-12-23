import type { AgilitasScope } from '@/lib/agilitas-scope';
import { brandName } from '@/lib/brand-name';
import { intelligenceHref, intelligenceScope, type IntelligenceScope } from '@/lib/intelligence-scope';
import { baselines, getBrandPulse, type IntelligenceContext } from '@/lib/intelligence-query';
import { rank } from '@/lib/portfolio';
import { addCompared, findRows, growth, pairs, propertyOf, queryRows, searchLink, windowOf, type Pair, type QueryRow, type Window } from '@/lib/search-console/report';
import { themeLabel } from '@/lib/themes';

// Opportunities come from fixed rules over counts, so each can be checked against the records behind it. No AI is involved.

export const GOALS = { trust: 'Protect trust', awareness: 'Grow awareness', demand: 'Capture demand', launch: 'Launch', sales: 'Drive sales' } as const;
export type Goal = keyof typeof GOALS;
export const isGoal = (value: string): value is Goal => Object.hasOwn(GOALS, value);

export type Proof = { text: string; href: string; source: string };
export type Focus = { theme?: string; terms?: { id: number; query: string }[] };
export type Opportunity = {
  key: string; goal: 'trust' | 'awareness' | 'demand'; title: string; why: string; proof: Proof[]; focus: Focus;
  /** First lines for the brief. [n] is the number of the proof a line rests on. A line without one is a suggestion. */
  start: { audience: string; message: string; channels: string };
  /** Which items show it best, for the examples added to the brief. */
  examples?: { theme: string; sentiment?: 'positive' | 'negative' };
};

const count = (n: number) => Math.round(n).toLocaleString('en-IN');
const items = (n: number) => `${count(n)} ${n === 1 ? 'item' : 'items'}`;
const share = (part: number, whole: number) => `${Math.round(100 * part / whole)}%`;
/** Too general to plan a campaign on: the brand itself, and items with no subject. */
const vague = new Set(['market', 'other']);

type Theme = ReturnType<typeof rank>[number];
export function coverageOpportunities(themes: Theme[], { name, compared, evidence }: { name: string; compared: boolean; evidence: (filters: Record<string, string>) => string }): Opportunity[] {
  const known = themes.filter(({ label }) => !vague.has(label));
  const list: Opportunity[] = [];
  const used = new Set<string>();
  const all = (theme: Theme): Proof => ({ text: `${items(theme.items)} about ${themeLabel(theme.label)}: ${count(theme.article.items)} news, ${count(theme.post.items)} social, ${count(theme.audience.items)} comments and tags.`, href: evidence({ theme: theme.label }), source: 'Coverage' });
  const tone = (theme: Theme, sentiment: 'positive' | 'negative'): Proof => ({ text: `${count(theme[sentiment])} of ${items(theme.items)} about ${themeLabel(theme.label)} are ${sentiment}, ${share(theme[sentiment], theme.items)}.`, href: evidence({ theme: theme.label, sentiment }), source: 'Coverage' });
  const loudest = (theme: Theme) => theme.audience.items > theme.post.items ? 'People who comment on or tag the brand on Instagram' : 'People who already post about it on social media';

  for (const theme of known.filter(({ negative, items }) => negative >= 3 && negative >= items * 0.1).toSorted((a, b) => b.negative - a.negative).slice(0, 2)) list.push({
    key: `fix:${theme.label}`, goal: 'trust', title: `Answer the criticism of ${themeLabel(theme.label)}`, why: `${count(theme.negative)} negative ${theme.negative === 1 ? 'item' : 'items'}, ${share(theme.negative, theme.items)} of this subject.`,
    proof: [tone(theme, 'negative'), all(theme)], focus: { theme: theme.label }, examples: { theme: theme.label, sentiment: 'negative' },
    start: { audience: 'People who raised the problem, and buyers who read their comments [1]', message: 'Say what went wrong, what is being fixed and by when [1]', channels: `Reply where the criticism was posted [1]\nA short answer on ${name}’s own handles` },
  });
  for (const theme of known.filter(({ post, audience, article }) => post.items + audience.items >= 20 && article.items <= (post.items + audience.items) * 0.05).slice(0, 2)) {
    used.add(theme.label);
    list.push({
      key: `news:${theme.label}`, goal: 'awareness', title: `Take ${themeLabel(theme.label)} from social to news`, why: `${count(theme.post.items + theme.audience.items)} social items and comments, but ${theme.article.items ? `only ${count(theme.article.items)} news` : 'no news'}.`,
      proof: [all(theme), ...theme.positive ? [tone(theme, 'positive')] : []], focus: { theme: theme.label }, examples: { theme: theme.label },
      start: { audience: `${loudest(theme)} [1]\nJournalists who cover the subject`, message: `What people already say about ${themeLabel(theme.label)}, told as a news story [1]`, channels: 'A pitch to journalists\nThe best posts, reused with permission [1]' },
    });
  }
  if (compared) for (const theme of known.filter(({ items, previous, label }) => !used.has(label) && previous >= 5 && items >= previous * 1.5).toSorted((a, b) => (b.items - b.previous) - (a.items - a.previous)).slice(0, 2)) {
    used.add(theme.label);
    list.push({
      key: `rising:${theme.label}`, goal: 'awareness', title: `Join the growing talk about ${themeLabel(theme.label)}`, why: `Up from ${count(theme.previous)} to ${items(theme.items)} on the period before.`,
      proof: [{ ...all(theme), text: `${all(theme).text} The period before had ${count(theme.previous)}.` }], focus: { theme: theme.label }, examples: { theme: theme.label },
      start: { audience: `${loudest(theme)} [1]`, message: `${name}’s own view of ${themeLabel(theme.label)} while people are talking about it [1]`, channels: 'Social posts while interest is high [1]' },
    });
  }
  for (const theme of known.filter(({ label, positive, items }) => !used.has(label) && positive >= 10 && positive >= items * 0.6).toSorted((a, b) => b.positive - a.positive).slice(0, 2)) list.push({
    key: `praise:${theme.label}`, goal: 'awareness', title: `Build on the praise for ${themeLabel(theme.label)}`, why: `${count(theme.positive)} positive items, ${share(theme.positive, theme.items)} of this subject.`,
    proof: [tone(theme, 'positive'), all(theme)], focus: { theme: theme.label }, examples: { theme: theme.label, sentiment: 'positive' },
    start: { audience: `${loudest(theme)} [2]`, message: `Repeat what people already praise, in their words [1]`, channels: `${name}’s own handles\nCreators and publications that were positive [1]` },
  });
  return list;
}

export function searchOpportunities(rows: QueryRow[], window: Window, pages: Pair[], { name, link }: { name: string; link: (more: Record<string, string>) => string }): Opportunity[] {
  const found = findRows(rows, window, pages);
  const list: Opportunity[] = [];
  const proofOf = (row: QueryRow): Proof => ({ text: `“${row.query}”: ${count(row.now.impressions)} impressions and ${count(row.now.clicks)} clicks in Google${window.compared ? `, ${count(row.before.impressions)} impressions the period before` : ''}${row.now.position === null ? '' : `, average position ${row.now.position.toFixed(1)}`}.`, href: link({ term: String(row.id) }), source: 'Google Search' });
  const add = (key: string, goal: Opportunity['goal'], group: QueryRow[], title: string, why: string, start: Opportunity['start']) => {
    const top = group.slice(0, 5);
    if (top.length) list.push({ key: `search:${key}`, goal, title, why, start, proof: top.map(proofOf), focus: { terms: top.map(({ id, query }) => ({ id, query })) } });
  };
  // A search that names neither the brand, its people nor a known product may be about something else entirely.
  const ours = (row: QueryRow) => row.kind === 'brand' || row.kind === 'person' || (row.kind === 'other' && Boolean(row.product));
  const names = (group: QueryRow[]) => group.slice(0, 2).map(({ query }) => `“${query}”`).join(' and ');
  const complaints = addCompared(found.complaints);
  if (complaints.now.impressions >= 50) add('complaints', 'trust', found.complaints, 'Answer doubts about fakes and refunds', `${count(complaints.now.impressions)} impressions for searches such as ${names(found.complaints)}.`,
    { audience: 'Buyers who check before they pay [1]', message: 'How to know a product is genuine, and where to buy it safely [1]', channels: 'A clear page on the website that Google can show [1]\nThe same answer pinned on social media' });
  const rising = found.rising.filter(ours);
  if (rising.length) add('rising', 'demand', rising, 'Meet the searches that are growing', `${names(rising)} ${rising.length > 1 ? 'are' : 'is'} up at least 50% on the period before.`,
    { audience: `People searching for ${name} now [1]`, message: 'Answer what they search for, with the product and where to buy it [1]', channels: 'The page Google shows for these searches [1]\nSearch ads, if the page does not rank first' });
  const missed = found.clicks.filter(ours);
  if (missed.length) add('clicks', 'demand', missed, 'Win clicks you already almost have', `${names(missed)} ${missed.length > 1 ? 'get' : 'gets'} less than half the click rate ${name} usually has at that position.`,
    { audience: 'People who see the result and pass it by [1]', message: 'A title and description that say what they get [1]', channels: 'The titles and descriptions of the pages Google shows [1]' });
  const gaps = [...found.gap, ...found.near].filter((row) => row.kind === 'other' && row.product).toSorted((a, b) => b.now.impressions - a.now.impressions);
  if (gaps.length) add('gap', 'demand', gaps, 'Be found for the products people ask for', `People search ${names(gaps)}, and ${name} is not near the top.`,
    { audience: 'People looking for the product, not yet for the brand [1]', message: `Why ${name} is a good answer to this search [1]`, channels: 'A buying guide or category page [1]\nReviews by creators and publications' });
  return list;
}

/** Opportunities of one brand for the period on screen. Links carry fixed dates, so they keep showing the same days later. */
export async function opportunities(context: IntelligenceContext) {
  const { project, scope } = context;
  const fixed = fixedScope(scope, scope.start, scope.end);
  const [pulse, base, property] = await Promise.all([getBrandPulse(context), baselines(context), propertyOf(project.id)]);
  const name = brandName(project.name);
  const coverage = coverageOpportunities(rank(pulse.filter(({ section }) => section === 'theme')), { name, compared: base.base, evidence: (filters) => intelligenceHref('/intelligence/evidence', fixed, filters) });
  // YouTube videos have no themes here until YouTube approves it, so they cannot show an opportunity.
  const collected = pulse.filter(({ section, kind }) => section === 'side' && kind !== 'video').reduce((all, row) => all + Number(row.items), 0);
  const window = property && windowOf(property, scope);
  if (!window) return { list: coverage, collected, searchDays: null, connected: Boolean(property?.readAt) };
  const [rows, pages] = await Promise.all([queryRows(project.id, window), pairs(project.id, window)]);
  const days: AgilitasScope = { ...fixed, start: window.start, end: window.end };
  return { list: [...coverage, ...searchOpportunities(rows, window, pages, { name, link: (more) => searchLink('/search/queries', project.id, days, more) })], collected, searchDays: window, connected: true };
}

/** The same brand and market for other days. Only what the planner counts by is kept. */
export function fixedScope(scope: Pick<IntelligenceScope, 'brand' | 'market'>, start: string, end: string) {
  return intelligenceScope({ brand: scope.brand?.toString(), market: scope.market, period: 'custom', start, end });
}

export const shift = (day: string, by: number) => new Date(Date.parse(`${day}T00:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);
export const validDay = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(day)) && new Date(day).toISOString().startsWith(day);
/** The CDP answers for at most 92 days, and one length must fit every source. */
export const MAX_LENGTH = 90;
export type Days = { start: string; end: string };

/**
 * The days to compare, all of one length: before the campaign, during it so far, and after it. Only days that are over
 * count. `after` is null until as many days have passed after the campaign as it lasted.
 */
export function resultDays(start: string, end: string, today: string): { length: number; before: Days; during: Days; after: Days | null; afterFrom: string; running: boolean } | null {
  const last = shift(today, -1);
  if (start > last) return null;
  const until = end < last ? end : last;
  const length = Math.round((Date.parse(until) - Date.parse(start)) / 86_400_000) + 1;
  const after = { start: shift(end, 1), end: shift(end, length) };
  const running = end > last;
  return { length, running, before: { start: shift(start, -length), end: shift(start, -1) }, during: { start, end: until }, after: !running && after.end <= last ? after : null, afterFrom: shift(after.end, 1) };
}

/** Growth in words a small number cannot mislead with. */
export function changeOf(now: number | null, before: number | null) {
  if (now === null || before === null) return null;
  if (Math.max(now, before) < 5) return 'too few';
  if (before < 5) return `+${count(now - before)}`;
  const change = Math.round(100 * growth(now, before)!);
  return `${change > 0 ? '+' : ''}${change}%`;
}

export type Line = { text: string; proof: number[] };
/** A brief field, line by line, with the proof numbers it names. A number with no proof behind it is dropped. */
export const lines = (value: string, proofs: number): Line[] => value.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => ({
  text: line.replace(/\s*\[\d+(?:\s*,\s*\d+)*\]/g, '').trim(),
  proof: [...new Set([...line.matchAll(/\[(\d+(?:\s*,\s*\d+)*)\]/g)].flatMap(([, list]) => list.split(',').map(Number)))].filter((n) => n >= 1 && n <= proofs),
})).filter(({ text }) => text);

export const FIELDS = { audience: 'Who it is for', message: 'What to say', channels: 'Where to say it' } as const;
export type Field = keyof typeof FIELDS;

const figures = (text: string) => (text.match(/\d[\d,.]*\d|\d/g) ?? []).map((n) => n.replaceAll(',', ''));
/** What the AI wrote, keeping only lines that name a real proof and use no figure that is missing from it. */
export function parseDraft(answer: string, proof: Pick<Proof, 'text'>[], brand = ''): { fields: Record<Field, string[]>; dropped: number } | null {
  let body: Record<string, unknown>;
  try { body = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1)); } catch { return null; }
  if (!body || typeof body !== 'object') return null;
  let dropped = 0;
  const fields = Object.fromEntries((Object.keys(FIELDS) as Field[]).map((field) => {
    const kept = (Array.isArray(body[field]) ? body[field] as unknown[] : []).slice(0, 5).flatMap((entry) => {
      const { text, proof: named } = (entry ?? {}) as { text?: unknown; proof?: unknown };
      const line = typeof text === 'string' ? text.replace(/\s+/g, ' ').replace(/\[[\d,\s]*\]/g, '').trim().slice(0, 300) : '';
      const numbers = Array.isArray(named) ? [...new Set(named)].filter((n): n is number => Number.isInteger(n) && n >= 1 && n <= proof.length) : [];
      const known = new Set(numbers.flatMap((n) => figures(proof[n - 1].text)));
      const spoken = brand ? line.replace(new RegExp(brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '') : line;
      if (!line || !numbers.length || figures(spoken).some((n) => !known.has(n))) { dropped++; return []; }
      return [`${line} [${numbers.join(', ')}]`];
    });
    return [field, kept];
  })) as Record<Field, string[]>;
  return { fields, dropped };
}
