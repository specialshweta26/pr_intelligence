import { createHmac } from 'node:crypto';

/** A made-up customer. Real customers never reach this app: for them the CDP gives counts only. */
export type Profile = { id: string; agreed: boolean | null; blocked: boolean; contact: boolean; boughtDays: number | null; messagedDays: number | null };
export type AudienceRules = { skipBoughtDays: number; skipMessagedDays: number; holdoutPct: number };

/** Why someone is left out, in the order the reasons are checked. Anyone may have several. */
export const LEFT_OUT = {
  agreed: 'Has not agreed to messages, or nobody recorded it', blocked: 'Asked not to be contacted, or the address bounced', contact: 'No email or phone for the channel',
  bought: 'Bought recently', messaged: 'Got a message recently',
} as const;
export type LeftOut = keyof typeof LEFT_OUT;

export const reasonsFor = (profile: Profile, rules: AudienceRules): LeftOut[] => [
  ...profile.agreed === true ? [] : ['agreed' as const], ...profile.blocked ? ['blocked' as const] : [], ...profile.contact ? [] : ['contact' as const],
  ...profile.boughtDays !== null && profile.boughtDays < rules.skipBoughtDays ? ['bought' as const] : [], ...profile.messagedDays !== null && profile.messagedDays < rules.skipMessagedDays ? ['messaged' as const] : [],
];

export type Group = 'A' | 'B' | 'holdout';
/**
 * Split people into two versions and a group that gets nothing. The place of each person comes from the seed alone,
 * so the same campaign always gives the same groups, in any order the people arrive.
 */
export function assign(ids: string[], holdoutPct: number, seed: string): Map<string, Group> {
  const order = [...new Set(ids)].map((id) => ({ id, place: createHmac('sha256', seed).update(id).digest('hex') })).toSorted((a, b) => a.place < b.place ? -1 : a.place > b.place ? 1 : 0);
  const held = Math.round(order.length * holdoutPct / 100);
  const half = held + Math.ceil((order.length - held) / 2);
  return new Map(order.map(({ id }, i) => [id, i < held ? 'holdout' : i < half ? 'A' : 'B']));
}

export function segment(profiles: Profile[], rules: AudienceRules, seed: string) {
  const reasons = Object.fromEntries(Object.keys(LEFT_OUT).map((key) => [key, 0])) as Record<LeftOut, number>;
  const eligible: string[] = [];
  for (const profile of profiles) {
    const why = reasonsFor(profile, rules);
    for (const reason of why) reasons[reason]++;
    if (!why.length) eligible.push(profile.id);
  }
  const groups = assign(eligible, rules.holdoutPct, seed);
  const count = (group: Group) => [...groups.values()].filter((value) => value === group).length;
  return { total: profiles.length, leftOut: profiles.length - eligible.length, reasons, eligible: eligible.length, a: count('A'), b: count('B'), holdout: count('holdout'), groups };
}
export type AudienceCounts = Omit<ReturnType<typeof segment>, 'groups'>;
