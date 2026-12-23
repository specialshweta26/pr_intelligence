import { createHash } from 'node:crypto';
import { DEFAULT_RULES, type Product, type Rules } from './products';
import type { AudienceRules } from './audience';

export const CAPABILITIES = {
  analyst: 'See products, margins and results', creator: 'Plan campaigns and write', reviewer: 'Approve the brand side: words, claims, pictures', merchandising: 'Approve products, stock and price',
  crm: 'Approve who gets it, and run the sending', budget: 'Approve the budget', administrator: 'Change rules, roles and switches',
} as const;
export type Capability = keyof typeof CAPABILITIES;
export const isCapability = (value: string): value is Capability => Object.hasOwn(CAPABILITIES, value);

/** The four sign-offs a campaign needs, and who may give each. */
export const REVIEWS = {
  brand: { label: 'Brand', by: 'reviewer', asks: 'Words, claims, pictures and rights' }, stock: { label: 'Stock and price', by: 'merchandising', asks: 'Product, stock, discount and margin' },
  customer: { label: 'Customers', by: 'crm', asks: 'Who gets it, who is left out, how often' }, budget: { label: 'Budget', by: 'budget', asks: 'Cost and what it has to earn back' },
} as const satisfies Record<string, { label: string; by: Capability; asks: string }>;
export type ReviewKind = keyof typeof REVIEWS;
export const isReview = (value: string): value is ReviewKind => Object.hasOwn(REVIEWS, value);

export const STATUSES = { draft: 'Draft', in_review: 'In review', approved: 'Approved', scheduled: 'Scheduled', running: 'Running', completed: 'Completed', rejected: 'Sent back', paused: 'Paused', failed: 'Stopped by a problem', cancelled: 'Cancelled' } as const;
export type Status = keyof typeof STATUSES;
const NEXT: Record<Status, Status[]> = {
  draft: ['in_review', 'cancelled'], in_review: ['approved', 'rejected', 'draft', 'cancelled'], approved: ['scheduled', 'draft', 'cancelled'], scheduled: ['running', 'paused', 'draft', 'cancelled'],
  running: ['completed', 'paused', 'failed', 'cancelled'], paused: ['scheduled', 'running', 'draft', 'cancelled'], failed: ['running', 'cancelled'], rejected: ['draft', 'cancelled'], completed: [], cancelled: [],
};
export const mayMove = (from: Status, to: Status) => NEXT[from].includes(to);

export type BrandRules = Rules & AudienceRules & { returnDays: number };
export const BRAND_RULES: BrandRules = { ...DEFAULT_RULES, skipBoughtDays: 14, skipMessagedDays: 3, holdoutPct: 10, returnDays: 30 };

/** Channels that reach one person at a time, so people can be held back and opt-outs matter. */
export const MESSAGES = ['email', 'whatsapp'] as const;
/** What is written for each of the two ideas. */
export const STUDIO = ['email', 'whatsapp', 'instagram', 'social_ad'] as const;

export type Brief = { article: string; discountPct: number; units: number | null; /** In paise. */ budget: number; currency: 'INR'; audience: AudienceRules & { segmentId: string | null; segmentName: string | null } };
/** One checked figure: what it says, where it comes from, for which time and when it was read. */
export type Evidence = { id: string; text: string; source: string; window: string; asOf: string; simulated: boolean };

type Plan = { name: string; goal: string; startDate: string | null; endDate: string | null; audience: string; message: string; channels: string };
type Piece = { id: number; channel: string; concept: string | null; day: string | null; parts: Record<string, string> };
type Concept = { letter: string; name: string; idea: string; imageBrief: string; videoBrief: string; assets: { ref: string; until: string | null }[] };
export type Content = { plan: Plan; brief: Brief; product: Pick<Product, 'article' | 'price' | 'cost'>; pieces: Piece[]; concepts: Concept[] };

/** Everything a reviewer signs off, in a fixed order. */
export function materialOf({ plan, brief, product, pieces, concepts }: Content) {
  return {
    plan: { name: plan.name, goal: plan.goal, startDate: plan.startDate, endDate: plan.endDate, audience: plan.audience, message: plan.message, channels: plan.channels },
    brief: { article: brief.article, discountPct: brief.discountPct, units: brief.units, budget: brief.budget, currency: brief.currency, audience: { holdoutPct: brief.audience.holdoutPct, skipBoughtDays: brief.audience.skipBoughtDays, skipMessagedDays: brief.audience.skipMessagedDays, segmentId: brief.audience.segmentId, segmentName: brief.audience.segmentName } },
    product: { article: product.article, price: product.price, cost: product.cost },
    concepts: concepts.toSorted((a, b) => a.letter.localeCompare(b.letter)).map(({ letter, name, idea, imageBrief, videoBrief, assets }) => ({ letter, name, idea, imageBrief, videoBrief, assets: assets.map(({ ref, until }) => ({ ref, until })) })),
    pieces: pieces.toSorted((a, b) => a.id - b.id).map(({ id, channel, concept, day, parts }) => ({ id, channel, concept, day, parts: Object.keys(parts).toSorted().map((key) => [key, parts[key]]) })),
  };
}
/** A short mark for the exact content. Any important change gives another one, and approvals count only for the mark they were given for. */
export const fingerprintOf = (content: Content) => createHash('sha256').update(JSON.stringify(materialOf(content))).digest('hex').slice(0, 24);

/** The state people should see: a campaign changed after it was submitted is a draft again, whatever was approved. */
export const statusNow = ({ status, submittedFingerprint }: { status: Status; submittedFingerprint: string | null }, fingerprint: string): Status =>
  ['in_review', 'approved', 'scheduled', 'rejected'].includes(status) && submittedFingerprint !== fingerprint ? 'draft' : status;

type Dated = { planId: number; name: string; article: string; segmentId: string | null; startDate: string | null; endDate: string | null; days: { channel: string; day: string }[] };
/** What gets in the way of a campaign in the calendar: the same product twice, or a second message to people on the same day. */
export function clashes(one: Dated, others: Dated[]): string[] {
  const list: string[] = [];
  for (const other of others) {
    if (other.planId === one.planId) continue;
    const overlap = one.startDate && one.endDate && other.startDate && other.endDate && one.startDate <= other.endDate && other.startDate <= one.endDate;
    if (overlap && other.article === one.article) list.push(`“${other.name}” promotes the same product in the same days, so the results could not be told apart.`);
    if (one.segmentId !== other.segmentId && one.segmentId && other.segmentId) continue;
    const same = [...new Set(one.days.filter((mine) => other.days.some((theirs) => theirs.channel === mine.channel && theirs.day === mine.day)).map(({ channel, day }) => `${channel === 'whatsapp' ? 'WhatsApp' : channel} on ${day}`))];
    if (same.length) list.push(`“${other.name}” also sends ${same.join(', ')}, and the same people may be in both.`);
  }
  return list;
}
