export const tagSignals = {
  tag: { label: 'Instagram tag', note: 'Meta lists the post as one that tags this handle.' },
  mention: { label: 'Caption mention', note: 'The caption also names this handle.' },
  hashtag: { label: 'Brand hashtag', note: 'The caption also has a hashtag with the brand name.' },
} as const;
export type TagSignal = keyof typeof tagSignals;

/**
 * What links a tagged post to the brand. Every post comes from Meta's list of tagged posts, so `tag` always
 * applies. Meta removes the @ from captions, so a mention is the exact handle written as a word of its own.
 */
export function tagSignalsOf(caption: string | null, handle: string | null | undefined, brand: string): TagSignal[] {
  const found: TagSignal[] = ['tag'];
  const text = caption?.toLowerCase() ?? '';
  const word = brand.toLowerCase().match(/[\p{L}\p{N}]+/u)?.[0] ?? '';
  const name = handle?.toLowerCase();
  // A handle that equals the brand name cannot be told apart from the name itself.
  if (name && name !== word && /^[\w.]+$/.test(name)
    && new RegExp(`(?<![\\p{L}\\p{N}_.#])${name.replaceAll('.', '\\.')}(?![\\p{L}\\p{N}_]|\\.[\\p{L}\\p{N}_])`, 'u').test(text)) found.push('mention');
  if (word.length > 2 && (text.match(/#[\p{L}\p{N}_]+/gu) ?? []).some((hashtag) => hashtag.includes(word))) found.push('hashtag');
  return found;
}
