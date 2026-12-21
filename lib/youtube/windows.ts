// Time windows and search text. Everything here is worked out without the network or the database.

const HOUR = 3_600_000;
export const DAY_MS = 24 * HOUR;
/** Reporting days are IST days, midnight to midnight. */
export const REPORT_OFFSET = '+05:30';

const istDays = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });
export const istDay = (at: Date) => istDays.format(at);
export const dayStart = (day: string) => new Date(`${day}T00:00:00${REPORT_OFFSET}`);
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
/** RFC 3339 without fractions, as publishedAfter and publishedBefore expect. */
export const rfc3339 = (at: Date) => at.toISOString().replace(/\.\d{3}Z$/, 'Z');

/** The last `days` complete IST days, newest first. */
export function completedDays(days: number, now = new Date()) {
  const today = istDay(now);
  return Array.from({ length: days }, (_, i) => addDays(today, -(i + 1)));
}

const SIZES = [24, 12, 6, 3, 1];
/** Cut a window into the next shorter size (24 → 12 → 6 → 3 → 1 hours), newest part first. Null at the shortest size allowed. */
export function splitWindow(start: Date, end: Date, minHours = 1): { start: Date; end: Date }[] | null {
  const hours = (end.getTime() - start.getTime()) / HOUR;
  const next = SIZES.find((size) => size < hours - 0.01 && size >= minHours);
  if (!next) return null;
  const parts: { start: Date; end: Date }[] = [];
  for (let to = end.getTime(); to > start.getTime(); to -= next * HOUR) {
    parts.push({ start: new Date(Math.max(start.getTime(), to - next * HOUR)), end: new Date(to) });
  }
  return parts;
}

/** Words that mean the brand in a video's text but are not searched for, such as a global name too common to search. */
export const RECOGNISE = 'recognise';

type SearchGroup = { id: number; kind: string; terms: string[]; excludeTerms: string[]; priority: number };
const phrase = (term: string) => /\s/.test(term) ? `"${term.replace(/"/g, '')}"` : term.replace(/["|]/g, '');

/**
 * The searches for a brand: groups joined with YouTube's OR where they fit, because each search costs one of the
 * day's few calls. Which group a video belongs to is read from its text afterwards. Competitors are searched on their own.
 */
export function searchQueries(groups: SearchGroup[], brandExcludes: string[], termsPerSearch = 12) {
  const byKind = [groups.filter(({ kind }) => kind !== 'competitor' && kind !== RECOGNISE), groups.filter(({ kind }) => kind === 'competitor')];
  const queries: { groupIds: number[]; query: string; competitor: boolean }[] = [];
  byKind.forEach((set, competitor) => {
    // One group can be larger than a search: it is spread over as many as it needs.
    const pieces = set.toSorted((a, b) => b.priority - a.priority).flatMap((group) => {
      const terms = [...new Set(group.terms.map((term) => term.trim()).filter(Boolean))];
      return Array.from({ length: Math.ceil(terms.length / termsPerSearch) }, (_, i) => ({ group, terms: terms.slice(i * termsPerSearch, (i + 1) * termsPerSearch) }));
    });
    let current: { ids: number[]; terms: string[]; excludes: Set<string> } | null = null;
    const push = () => {
      if (!current?.terms.length) return;
      const excludes = [...current.excludes].map((term) => `-${phrase(term)}`).join(' ');
      queries.push({ groupIds: [...new Set(current.ids)], query: `${current.terms.map(phrase).join('|')}${excludes ? ` ${excludes}` : ''}`, competitor: competitor === 1 });
    };
    for (const { group, terms } of pieces) {
      if (!current || current.terms.length + terms.length > termsPerSearch) { push(); current = { ids: [], terms: [], excludes: new Set(brandExcludes) }; }
      current.ids.push(group.id);
      for (const term of terms) if (!current.terms.some((known) => known.toLowerCase() === term.toLowerCase())) current.terms.push(term);
      // A group's own exclusions apply to the search only when the search is that group alone.
    }
    push();
  });
  return queries;
}

/** A search without its exclusions. Ruling out more words only narrows it, so a day read with the wider search stays read. */
export const searchCore = (query: string | null) => (query ?? '').replace(/ -("[^"]*"|\S+)/g, '');

/** The next scheduled collection after `now`. */
export function nextScheduled(schedule: string[], now = new Date()) {
  const today = istDay(now);
  for (const day of [today, addDays(today, 1)]) {
    for (const time of schedule) {
      const at = new Date(`${day}T${time}:00${REPORT_OFFSET}`);
      if (at > now) return at;
    }
  }
  return null;
}
/** The latest scheduled time that has passed. */
export function lastScheduled(schedule: string[], now = new Date()) {
  const today = istDay(now);
  for (const day of [today, addDays(today, -1)]) {
    for (const time of schedule.toReversed()) {
      const at = new Date(`${day}T${time}:00${REPORT_OFFSET}`);
      if (at <= now) return at;
    }
  }
  return null;
}
