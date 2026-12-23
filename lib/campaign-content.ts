import { figures } from '@/lib/campaign-planner';

type Part = { label: string; max: number; rows?: number };
type Channel = { label: string; ask: string; parts: Record<string, Part> };
/** What can be written, and how long each part may be. Limits are those of the platforms, or a sensible length where there is none. */
export const CHANNELS = {
  instagram: { label: 'Instagram post', ask: 'a caption whose first line stops the scroll', parts: { caption: { label: 'Caption', max: 2200, rows: 6 }, hashtags: { label: 'Hashtags', max: 300 } } },
  linkedin: { label: 'LinkedIn post', ask: 'a post of 80 to 150 words', parts: { post: { label: 'Post', max: 3000, rows: 7 } } },
  x: { label: 'X post', ask: 'one post', parts: { post: { label: 'Post', max: 280, rows: 3 } } },
  search_ad: { label: 'Google search ad', ask: 'three headlines and two descriptions that work in any order', parts: { headline1: { label: 'Headline 1', max: 30 }, headline2: { label: 'Headline 2', max: 30 }, headline3: { label: 'Headline 3', max: 30 }, description1: { label: 'Description 1', max: 90 }, description2: { label: 'Description 2', max: 90 } } },
  social_ad: { label: 'Instagram or Facebook ad', ask: 'an ad with one clear action', parts: { text: { label: 'Main text', max: 500, rows: 4 }, headline: { label: 'Headline', max: 40 }, description: { label: 'Description', max: 30 } } },
  email: { label: 'Email', ask: 'a short email with one action', parts: { subject: { label: 'Subject', max: 60 }, preview: { label: 'Preview text', max: 90 }, body: { label: 'Body', max: 3000, rows: 9 }, button: { label: 'Button', max: 30 } } },
  whatsapp: { label: 'WhatsApp message', ask: 'a short, friendly message with one action, for people who agreed to get it', parts: { body: { label: 'Message', max: 700, rows: 5 }, button: { label: 'Button', max: 25 } } },
  landing: { label: 'Landing page', ask: 'the words of a landing page', parts: { title: { label: 'Title in Google', max: 60 }, meta: { label: 'Description in Google', max: 155, rows: 2 }, headline: { label: 'Headline', max: 80 }, body: { label: 'Page text', max: 4000, rows: 9 }, button: { label: 'Button', max: 30 } } },
  pitch: { label: 'Pitch to a journalist', ask: 'a pitch under 150 words that leads with the news', parts: { subject: { label: 'Subject', max: 80 }, body: { label: 'Message', max: 2000, rows: 8 } } },
  video: { label: 'Short video script', ask: 'a script of 15 to 30 seconds with shots', parts: { hook: { label: 'First 3 seconds', max: 200, rows: 2 }, script: { label: 'Shots and words', max: 2500, rows: 9 } } },
  visual: { label: 'Visual brief for a designer', ask: 'a brief a designer can work from, not an image', parts: { idea: { label: 'Idea', max: 500, rows: 3 }, look: { label: 'Look and composition', max: 1500, rows: 5 }, words: { label: 'Words on the image', max: 120 } } },
} as const satisfies Record<string, Channel>;
export type ChannelId = keyof typeof CHANNELS;
export const isChannel = (value: string): value is ChannelId => Object.hasOwn(CHANNELS, value);
export const partsOf = (channel: ChannelId) => Object.entries(CHANNELS[channel].parts as Record<string, Part>);

/** Characters as people count them, so an emoji is one. */
export const lengthOf = (text: string) => [...text].length;
const plain = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, ' ');
/** The forbidden words a text uses. Whole words only: "cure" is not found in "secure". */
export function avoided(text: string, avoid: string) {
  const inside = plain(text);
  return [...new Set(avoid.split('\n').map((line) => line.replace(/^[-•*\s]+/, '').trim()).filter(Boolean))].filter((word) =>
    new RegExp(`(^|[^\\p{L}\\p{N}])${plain(word).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'u').test(inside));
}

export type Check = { blocks: boolean; text: string };
/** What is wrong with a piece of copy. `sources` is everything a figure may come from; `names` hold digits that are no figures. */
export function checksOf(channel: ChannelId, parts: Record<string, string>, { avoid, sources, names = [] }: { avoid: string; sources: string[]; names?: string[] }): Check[] {
  const list: Check[] = [];
  for (const [key, { label, max }] of partsOf(channel)) {
    const length = lengthOf(parts[key] ?? '');
    if (!length) list.push({ blocks: true, text: `${label} is empty.` });
    if (length > max) list.push({ blocks: true, text: `${label} is ${length - max} characters too long.` });
  }
  const text = partsOf(channel).map(([key]) => parts[key] ?? '').join('\n');
  const words = avoided(text, avoid);
  if (words.length) list.push({ blocks: true, text: `Uses words the brand guide forbids: ${words.join(', ')}.` });
  const known = new Set(sources.flatMap(figures));
  const spoken = names.filter(Boolean).reduce((rest, name) => rest.replace(new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), ''), text);
  // The seconds and shot numbers of a script are directions, not claims.
  const unknown = channel === 'video' ? [] : [...new Set(figures(spoken))].filter((n) => !known.has(n));
  if (unknown.length) list.push({ blocks: false, text: `Check these figures, they are in no source or guide: ${unknown.join(', ')}.` });
  return list;
}

/** The parts of an AI answer, or null when it holds none of them. */
export function parseParts(channel: ChannelId, answer: string) {
  let body: unknown;
  try { body = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1)); } catch { return null; }
  const values = Object.fromEntries(partsOf(channel).map(([key, { max }]) => { const value = (body as Record<string, unknown> | null)?.[key]; return [key, typeof value === 'string' ? value.trim().slice(0, max * 2) : '']; }));
  return Object.values(values).some(Boolean) ? values : null;
}

type Plan = { proof: { text: string }[]; audience: string; message: string; channels: string; reason: string; name: string; startDate: string | null; endDate: string | null };
/** Everything a figure in the copy may come from: the facts, the brief and dates people wrote, and the brand guide. */
export const sourcesOf = (plan: Plan, guide: Record<string, string>) => [...plan.proof.map(({ text }) => text), plan.name, plan.reason, plan.audience, plan.message, plan.channels, ...[plan.startDate, plan.endDate].flatMap((day) => day ? day.split('-').map((part) => String(Number(part))) : []), ...Object.values(guide)];

const words = (text: string) => plain(text).match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
/** The lines that use only words of the text they were taken from. An AI asked to sort guidelines may add praise of its own. */
export function onlyFrom(value: string, text: string) {
  const known = new Set(words(text));
  return value.split('\n').map((line) => line.trim()).filter((line) => line && words(line).every((word) => known.has(word))).join('\n');
}
