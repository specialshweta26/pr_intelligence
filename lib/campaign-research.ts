import type { rank } from '@/lib/portfolio';
import { netSentiment } from '@/lib/portfolio';

type Theme = ReturnType<typeof rank>[number];
export const SIDES = ['article', 'post', 'audience'] as const;
export type Side = (typeof SIDES)[number];
/** Fewer rated items than this say too little about how a side feels. */
export const ENOUGH = 5;
export type Comparison = { theme: string; sides: Record<Side, { items: number; net: number | null }>; gap: number | null; best: Side | null; worst: Side | null; silent: Side[] };

/** What news, social posts and the brand's community each say about a subject, largest disagreement first. */
export function compareSides(themes: Theme[], shown: readonly Side[] = SIDES): Comparison[] {
  return themes.filter(({ label }) => label !== 'other' && label !== 'market').map((theme) => {
    const sides = Object.fromEntries(SIDES.map((side) => { const tally = theme[side]; const rated = tally.positive + tally.neutral + tally.mixed + tally.negative; return [side, { items: tally.items, net: rated >= ENOUGH ? netSentiment(tally) : null }]; })) as Comparison['sides'];
    const known = shown.filter((side) => sides[side].net !== null).toSorted((a, b) => sides[b].net! - sides[a].net!);
    const [best, worst] = known.length > 1 ? [known[0], known.at(-1)!] : [null, null];
    const loud = shown.some((side) => sides[side].items >= 20);
    return { theme: theme.label, sides, best, worst, gap: best && worst ? Math.round(sides[best].net! - sides[worst].net!) : null, silent: loud ? shown.filter((side) => sides[side].items === 0) : [] };
  }).filter(({ sides }) => shown.some((side) => sides[side].items >= ENOUGH)).toSorted((a, b) => (b.gap ?? -1) - (a.gap ?? -1));
}
/** From this many points apart, two sides are said to disagree. */
export const APART = 30;
