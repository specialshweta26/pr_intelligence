// The classifier returns free-text topics ("investment", "investments", "brand partnership"),
// which split one subject across many labels. A theme is a stable group of those topics.
// Rules run in order and the first match wins, so each topic belongs to exactly one theme.
// Patterns must stay valid in both JavaScript and Postgres: no \b, \m or lookarounds.
const START = '(^|[^a-z])';

const rules = [
  ['investment', 'Investment & ownership', 'invest|fund(ing|rais)|merger|acqui|owner|stake|sharehold|private equity|financ|revenue|valuation'],
  ['leadership', 'Leadership & people', 'leader|management|appoint|personnel|hire|hiring|executive|founder|ceo([^a-z]|$)'],
  ['ambassador', 'Athletes & ambassadors', 'virat|kohli|celebrit|ambassador|endorse|athletes?([^a-z]|$)|players?([^a-z]|$)'],
  ['experience', 'Quality & customer experience', 'quality|customer|deliver|order|return|refund|sizing|fit([^a-z]|$)|support|durab|comfort|complain|ratings?([^a-z]|$)'],
  ['pricing', 'Price & offers', 'pric|offer|discount|sale([^a-z]|$)|deals?([^a-z]|$)|resale|promotions?([^a-z]|$)|giveaway'],
  ['retail', 'Retail & expansion', 'retail|stores?([^a-z]|$)|expansion|market entry|distribution|stock|restock|availab|shopping'],
  ['partnership', 'Partnerships & collaborations', 'partner|collab|licens|sponsor'],
  ['market', 'Brand & market', 'market|business|compet|strateg|brand|positioning|viral|social media|sportswear|growth|nike|adidas|puma|asics?([^a-z]|$)'],
  ['product', 'Products & launches', 'launch|product|footwear|shoes?([^a-z]|$)|sneaker|apparel|design|innovat|technolog|release|limited edition|new arrival|unbox|review|fashion|lifestyle|style|gear|boots?([^a-z]|$)'],
  ['sport', 'Sport & performance', 'sport|run(ning|ners?)?([^a-z]|$)|racing|marathon|trail|cricket|football|basketball|tennis|golf|performance|training|fitness|gym|yoga|hiking|outdoor|ipl([^a-z]|$)'],
] as const;

export type ThemeId = typeof rules[number][0] | 'other';
export const themes: { id: ThemeId; label: string; pattern?: string }[] = [
  ...rules.map(([id, label, pattern]) => ({ id, label, pattern: `${START}(${pattern})` })),
  { id: 'other', label: 'General mentions' },
];
export const themeIds = themes.map(({ id }) => id);
export const themeLabel = (id: string) => themes.find((theme) => theme.id === id)?.label ?? id;

export function themeOf(topic: string): ThemeId {
  const value = topic.trim().toLowerCase();
  return themes.find(({ pattern }) => pattern && new RegExp(pattern).test(value))?.id ?? 'other';
}
