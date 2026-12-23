import type { Profile } from './audience';
import type { Product, Rules } from './products';

// Made-up data for trying the workspace. None of it describes a real product, customer or sale.
export const SAMPLE_RULES: Rules = { targetWeeks: 6, marginFloor: 30, safety: 50, variable: 150_00, taxPct: 18, staleHours: 48 };

/** Made-up campaigns get a made-up tax rate and delivery cost where the brand has none. Real ones never do. */
export const rulesFor = <T extends Rules>(mode: 'sample' | 'live', rules: T): T => mode === 'live' ? rules : { ...rules, taxPct: rules.taxPct ?? SAMPLE_RULES.taxPct, variable: rules.variable ?? SAMPLE_RULES.variable };

export function sampleProducts(now: Date): Product[] {
  const fresh = new Date(now.getTime() - 3 * 3_600_000).toISOString();
  const base = { image: null, reserved: 0, blocked: 0, restricted: false, returnPct: 8, asOf: fresh, sizes: 'full' as const };
  return [
    { ...base, article: 'SAMPLE-A', name: 'Sample Style A', category: 'Shoes', price: 2950_00, cost: 1050_00, onHand: 1200, reserved: 100, blocked: 50, weekly: 100, talk: { now: 64, before: 31 } },
    { ...base, article: 'SAMPLE-B', name: 'Sample Style B', category: 'Shoes', price: 3540_00, cost: 1300_00, onHand: 1900, reserved: 60, blocked: 0, weekly: 90, sizes: 'gaps', talk: { now: 22, before: 25 } },
    { ...base, article: 'SAMPLE-C', name: 'Sample Track Jacket', category: 'Clothing', price: 2360_00, cost: 820_00, onHand: 780, reserved: 20, blocked: 10, weekly: 40, talk: { now: 9, before: 12 } },
    { ...base, article: 'SAMPLE-D', name: 'Sample Court Shoe', category: 'Shoes', price: 4130_00, cost: 1500_00, onHand: 520, reserved: 30, blocked: 0, weekly: 70, talk: { now: 88, before: 40 } },
    { ...base, article: 'SAMPLE-E', name: 'Sample Cap', category: 'Accessories', price: 708_00, cost: 390_00, onHand: 2400, reserved: 0, blocked: 0, weekly: 110, talk: { now: 5, before: 6 } },
    { ...base, article: 'SAMPLE-F', name: 'Sample Partner Edition', category: 'Shoes', price: 5900_00, cost: 1900_00, onHand: 900, weekly: 35, restricted: true, talk: { now: 120, before: 60 } },
    { ...base, article: 'SAMPLE-G', name: 'Sample Slides', category: 'Shoes', price: 1416_00, cost: 420_00, onHand: 640, weekly: 0 },
    { ...base, article: 'SAMPLE-H', name: 'Sample Socks, pack of 3', category: 'Accessories', price: 590_00, cost: 150_00, onHand: 1500, weekly: 120, asOf: new Date(now.getTime() - 5 * 86_400_000).toISOString() },
    { ...base, article: 'SAMPLE-I', name: 'Sample Training Tee', category: 'Clothing', price: 1180_00, cost: 380_00, onHand: 610, weekly: 95, talk: { now: 14, before: 13 } },
  ];
}

/** 12,000 made-up people, 2,000 of whom may not be messaged. Several of those have more than one reason. */
export function sampleProfiles(projectId: number): Profile[] {
  return Array.from({ length: 12_000 }, (_, i) => {
    const out = i < 2000;
    return { id: `sample-${projectId}-${i}`, agreed: out && i < 900 ? i % 3 ? false : null : true, blocked: out && i >= 700 && i < 1150, contact: !(out && i >= 1100 && i < 1500),
      boughtDays: out && i >= 1450 && i < 1800 ? 5 : i % 4 ? null : 90, messagedDays: out && i >= 1750 ? 1 : null };
  });
}

/** Buyers of the made-up result: 3 in 100 of those messaged, 2 in 100 of those held back. */
export const sampleBuyers = (assigned: number, group: 'treatment' | 'holdout') => Math.round(assigned * (group === 'treatment' ? 0.03 : 0.02));
