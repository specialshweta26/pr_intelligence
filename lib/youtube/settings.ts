import { getMeta, setMeta } from '@/lib/db';

export const WORK_KINDS = ['daily', 'retry', 'reconcile', 'backfill', 'extra'] as const;
export type WorkKind = (typeof WORK_KINDS)[number];

export type YoutubeSettings = {
  /** The engine replaces the old two-keyword YouTube search for every brand set up here. */
  enabled: boolean;
  /** Your Google Cloud project's own limits, from its Quotas page. Google's defaults: 100 searches and 10,000 units a day. */
  searchesPerDay: number;
  unitsPerDay: number;
  /** Searches kept for the scheduled collection and rechecks, so a backfill cannot use them up. */
  reservedSearches: number;
  /** Which work goes first when calls are short. */
  order: WorkKind[];
  /** Times of the scheduled collection, IST. */
  schedule: string[];
  /** A window with more pages than this, and more to come, is split into shorter ones. */
  splitAfterPages: number;
  /** The shortest window a split makes: 1, 3, 6 or 12 hours. */
  minWindowHours: number;
  /** Pages read at the shortest window before it is reported as partly collected. */
  maxPages: number;
  /** Terms put in one search with YouTube's OR. */
  termsPerSearch: number;
  /** A video found this long after it was published counts as found late. */
  lateHours: number;
  /** Comments on relevant videos newer than this many days are collected. */
  commentDays: number;
  /**
   * YouTube allows no new metrics made from its data (Developer Policies III.E.4.h) nor totals across unrelated
   * channels (III.E.2.a) without approval. Off: YouTube is left out of AI analysis, media value and engagement totals.
   */
  derivedAnalysisApproved: boolean;
};

export const DEFAULT_SETTINGS: YoutubeSettings = {
  enabled: false, searchesPerDay: 100, unitsPerDay: 10_000, reservedSearches: 45,
  order: [...WORK_KINDS],
  schedule: ['06:00', '12:00', '18:00', '23:30'], splitAfterPages: 3, minWindowHours: 1, maxPages: 10,
  termsPerSearch: 12, lateHours: 48, commentDays: 30, derivedAnalysisApproved: false,
};

const KEY = 'youtube_settings';
const whole = (value: unknown, min: number, max: number, fallback: number) => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

const cleanOrder = (raw: unknown): WorkKind[] => {
  const given = (Array.isArray(raw) ? raw : []).filter((kind): kind is WorkKind => WORK_KINDS.includes(kind as WorkKind));
  return [...new Set([...given, ...WORK_KINDS])];
};

/** Anything out of range falls back, so a typo in the setup page cannot stop or overrun collection. */
export function cleanSettings(raw: Partial<Record<keyof YoutubeSettings, unknown>> | null | undefined): YoutubeSettings {
  const d = DEFAULT_SETTINGS;
  const searchesPerDay = whole(raw?.searchesPerDay, 0, 1_000_000, d.searchesPerDay);
  const schedule = Array.isArray(raw?.schedule) ? raw.schedule.map(String).filter((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t)) : d.schedule;
  return {
    enabled: raw?.enabled === true,
    searchesPerDay, unitsPerDay: whole(raw?.unitsPerDay, 0, 100_000_000, d.unitsPerDay),
    reservedSearches: Math.min(searchesPerDay, whole(raw?.reservedSearches, 0, 1_000_000, d.reservedSearches)),
    order: cleanOrder(raw?.order), schedule: [...new Set(schedule)].sort(), splitAfterPages: whole(raw?.splitAfterPages, 1, 20, d.splitAfterPages),
    minWindowHours: [1, 3, 6, 12].includes(Number(raw?.minWindowHours)) ? Number(raw!.minWindowHours) : d.minWindowHours,
    maxPages: whole(raw?.maxPages, 1, 20, d.maxPages), termsPerSearch: whole(raw?.termsPerSearch, 1, 25, d.termsPerSearch),
    lateHours: whole(raw?.lateHours, 1, 24 * 30, d.lateHours), commentDays: whole(raw?.commentDays, 1, 90, d.commentDays),
    derivedAnalysisApproved: raw?.derivedAnalysisApproved === true,
  };
}

export async function youtubeSettings() {
  return cleanSettings(await getMeta<Partial<YoutubeSettings>>(KEY));
}

export async function saveYoutubeSettings(change: Partial<YoutubeSettings>) {
  const next = cleanSettings({ ...await youtubeSettings(), ...change });
  await setMeta(KEY, next);
  return next;
}
