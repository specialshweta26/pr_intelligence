import type { searchProperties } from '@/lib/db/schema';

// What a search is about, by rules. No AI: the same search always gets the same answer, and the words can be read in Setup.

export const KINDS = { brand: 'Branded', person: 'Celebrity', other: 'Non-branded', unrelated: 'Unrelated' } as const;
export const SEGMENTS = {
  brand: 'Brand name only', category: 'Brand + category', product: 'Brand + product', transaction: 'Brand + buying', price: 'Brand + price', reputation: 'Brand + reputation',
  retail: 'Brand + store', support: 'Brand + after purchase', comparison: 'Brand against another', person: 'Celebrity', discovery: 'Non-branded', unrelated: 'Unrelated',
} as const;
export const INTENTS = { awareness: 'Awareness', consideration: 'Consideration', purchase: 'Purchase', comparison: 'Comparison', after: 'After purchase' } as const;
export type Kind = keyof typeof KINDS;
export type Segment = keyof typeof SEGMENTS;
export type Intent = keyof typeof INTENTS;
export type Verdict = { kind: Kind; segment: Segment; intent: Intent; product: string | null };
export type Words = Pick<typeof searchProperties.$inferSelect, 'brandTerms' | 'peopleTerms' | 'competitorTerms' | 'productTerms' | 'excludeTerms'>;

const SIGNS = {
  support: ['return', 'returns', 'refund', 'exchange', 'warranty', 'track order', 'order status', 'order tracking', 'tracking', 'customer care', 'customer support', 'customer service', 'contact number', 'helpline', 'cancel order', 'delivery time'],
  reputation: ['review', 'reviews', 'rating', 'ratings', 'original', 'genuine', 'fake', 'real or fake', 'quality', 'complaint', 'complaints', 'scam', 'legit', 'good or bad', 'worth it', 'owner', 'made in'],
  retail: ['store', 'stores', 'near me', 'nearby', 'showroom', 'outlet', 'outlets', 'mall', 'shop near', 'store locator', 'address', 'dealer'],
  transaction: ['buy', 'order', 'shop online', 'online shopping', 'online', 'discount', 'offer', 'offers', 'sale', 'coupon', 'coupon code', 'promo code', 'deal', 'deals', 'restock', 'pre order', 'preorder'],
  price: ['price', 'prices', 'cost', 'rate', 'cheap', 'under', 'mrp', 'how much'],
  comparison: ['vs', 'versus', 'compare', 'comparison', 'or', 'better than', 'alternative', 'alternatives'],
};
/** Words that ask about trust because something went wrong. */
export const COMPLAINTS = ['fake', 'complaint', 'complaints', 'scam', 'refund', 'legit', 'real or fake', 'good or bad'];

/** Products first by their most exact words, so "running shoes" is not only "shoes". */
const PRODUCTS: [string, string[], boolean][] = [
  ['Running shoes', ['running shoes', 'running shoe', 'runners', 'jogging shoes'], true], ['Walking shoes', ['walking shoes', 'walking shoe'], true], ['Trail and hiking shoes', ['trail shoes', 'trail running', 'hiking shoes', 'trekking shoes', 'hiking boots'], true],
  ['Cricket shoes', ['cricket shoes', 'cricket shoe', 'cricket spikes', 'spikes'], true], ['Training and gym shoes', ['gym shoes', 'training shoes', 'workout shoes'], true], ['Football shoes', ['football shoes', 'football boots', 'studs'], true],
  ['Tennis and court shoes', ['tennis shoes', 'badminton shoes', 'court shoes'], true], ['Casual shoes and sneakers', ['sneakers', 'sneaker', 'casual shoes'], true], ['Slides and sandals', ['slides', 'slippers', 'sandals', 'slipper', 'flip flops', 'recovery slides'], true],
  ['Jerseys', ['jersey', 'jerseys'], true], ['T-shirts and polos', ['t shirt', 't shirts', 'tshirt', 'tshirts', 'tee', 'polo', 'polos'], true], ['Tracksuits and track pants', ['tracksuit', 'tracksuits', 'track pants', 'trackpants', 'track pant', 'joggers', 'lower'], true],
  ['Sweatshirts and jackets', ['sweatshirt', 'sweatshirts', 'hoodie', 'hoodies', 'jacket', 'jackets', 'sweater'], true], ['Shorts', ['shorts'], true], ['Socks', ['socks'], true], ['Bags', ['bag', 'bags', 'backpack', 'kit bag'], true], ['Caps', ['cap', 'caps'], true],
  ['Shoes, any kind', ['shoes', 'shoe', 'footwear'], false], ['Clothing, any kind', ['clothes', 'clothing', 'apparel', 'activewear', 'sportswear'], false],
];

const plain = (text: string) => text.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
const has = (query: string, words: string[]) => words.some((word) => ` ${query} `.includes(` ${word} `));
const clean = (words: string[]) => words.map(plain).filter(Boolean);

/** `Name: word, word` or just the name, which is then its own word. */
export function productLine(line: string): [string, string[]] {
  const [name, words] = [line.split(':')[0].trim(), line.split(':').slice(1).join(':')];
  return [name, clean(words.trim() ? words.split(',') : [name])];
}

/** A classifier for one brand's words. */
export function classifier(words: Words): (query: string) => Verdict {
  const [brand, people, competitors, exclude] = [words.brandTerms, words.peopleTerms, words.competitorTerms, words.excludeTerms].map(clean);
  const own = words.productTerms.map(productLine).filter(([name, terms]) => name && terms.length);
  return (raw) => {
    const query = plain(raw);
    // "one 8" and "one8" are one name: a name of four letters or more is also looked for with its spaces taken out.
    const joined = query.split(' ');
    const pairs = new Set([...joined, ...joined.slice(1).map((word, i) => joined[i] + word)]);
    const isBrand = brand.some((term) => has(query, [term]) || (term.replaceAll(' ', '').length >= 4 && pairs.has(term.replaceAll(' ', ''))));
    const isPerson = has(query, people);
    const mine = own.find(([, terms]) => has(query, terms));
    const common = PRODUCTS.find(([, terms]) => has(query, terms));
    const product = mine?.[0] ?? common?.[0] ?? null;
    if (has(query, exclude)) return { kind: 'unrelated', segment: 'unrelated', intent: 'awareness', product: null };
    // "or" compares only next to another brand: "real or fake" is about trust.
    const rival = has(query, competitors);
    const versus = rival || has(query, SIGNS.comparison.filter((word) => word !== 'or'));
    const sign = versus && (isBrand || rival) ? 'comparison' : (['support', 'reputation', 'retail', 'transaction', 'price'] as const).find((name) => has(query, SIGNS[name]));
    const intent: Intent = sign === 'comparison' ? 'comparison' : sign === 'support' ? 'after' : sign === 'reputation' ? 'consideration' : sign ? 'purchase' : product ? 'consideration' : 'awareness';
    const kind: Kind = isBrand ? 'brand' : isPerson ? 'person' : 'other';
    const segment: Segment = !isBrand ? isPerson ? 'person' : 'discovery' : sign ?? (mine || common?.[2] ? 'product' : product ? 'category' : 'brand');
    return { kind, segment, intent, product };
  };
}

export const complains = (query: string) => has(plain(query), COMPLAINTS);
