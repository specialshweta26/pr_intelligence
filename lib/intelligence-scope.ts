import { themeIds } from '@/lib/themes';

export const intelligenceTimeZone = 'Asia/Kolkata';
const dayMs = 86_400_000;
const clock = new Intl.DateTimeFormat('sv-SE', { timeZone: intelligenceTimeZone });
const absoluteDay = (day: string) => new Date(`${day}T00:00:00+05:30`).toISOString();
const date = (day: string) => new Date(`${day}T00:00:00Z`);
const shift = (day: string, offset: number) => new Date(date(day).getTime() + offset * dayMs).toISOString().slice(0, 10);

export const intelligencePeriods = {
  today: 'Today', yesterday: 'Yesterday', '7d': 'Last 7 days', week: 'This week', lastWeek: 'Last week',
  '30d': 'Last 30 days', month: 'This month', lastMonth: 'Last month', '45d': 'Last 45 days',
  '60d': 'Last 60 days', '90d': 'Last 90 days', '180d': 'Last 180 days', '365d': 'Last 365 days', custom: 'Custom date range',
} as const;
export const intelligenceSentiments = ['positive', 'negative', 'neutral', 'mixed', 'unclassified'] as const;
export const intelligenceKinds = { article: 'News articles', post: 'Social and other posts', video: 'YouTube videos', audience: 'Instagram audience' } as const;
export const intelligenceInteractions = { comments: 'Comments and replies', comment: 'Comments', reply: 'Replies', tag: 'Tagged posts', mention: '@mentions', dm: 'Direct messages' } as const;
export const intelligenceBuckets = { day: 'Daily', week: 'Weekly', month: 'Monthly' } as const;
const formats = ['image', 'reel', 'video', 'carousel', 'unknown'] as const;
type Period = keyof typeof intelligencePeriods;
type ParamValue = string | string[] | undefined;
export type IntelligenceParams = Record<string, ParamValue>;

function calendarDay(value?: string) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const parsed = date(value);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value ? value : undefined;
}

function enumValue<T extends string>(value: string | undefined, values: readonly T[]): T | undefined {
  return values.find((option) => value === option);
}

export function positiveId(value?: string) {
  if (!value || !/^\d+$/.test(value)) return undefined;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 && id <= 2_147_483_647 ? id : undefined;
}

function periodDates(period: Period, today: string) {
  const lastDay = shift(today, -1);
  const week = shift(today, -((date(today).getUTCDay() + 6) % 7));
  const month = `${today.slice(0, 7)}-01`;
  if (period === 'today') return [today, today];
  if (period === 'yesterday') return [lastDay, lastDay];
  if (period === 'week') return [week, today];
  if (period === 'lastWeek') return [shift(week, -7), shift(week, -1)];
  if (period === 'month') return [month, today];
  if (period === 'lastMonth') {
    const last = shift(month, -1);
    return [`${last.slice(0, 7)}-01`, last];
  }
  return [shift(today, -(Number.parseInt(period, 10) || 30) + 1), today];
}

export function intelligenceScope(params: IntelligenceParams, now = new Date()) {
  const read = (name: string) => typeof params[name] === 'string' ? params[name] : undefined;
  const today = clock.format(now);
  let period = enumValue(read('period'), Object.keys(intelligencePeriods) as Period[]) ?? '30d';
  const customFrom = calendarDay(read('start'));
  const customTo = calendarDay(read('end'));
  const rangeValid = Boolean(customFrom && customTo && customFrom >= '1900-01-01' && customFrom <= customTo
    && customTo <= today && date(customTo).valueOf() - date(customFrom).valueOf() < 365 * dayMs);
  const invalidRange = period === 'custom' && !rangeValid;
  if (invalidRange) period = '30d';
  const [start, end] = period === 'custom' && customFrom && customTo ? [customFrom, customTo] : periodDates(period, today);
  const length = Math.round((date(end).valueOf() - date(start).valueOf()) / dayMs) + 1;
  const kind = enumValue(read('kind'), Object.keys(intelligenceKinds) as (keyof typeof intelligenceKinds)[]);
  return {
    brand: positiveId(read('brand')), period, start, end, today, invalidRange,
    from: absoluteDay(start), to: absoluteDay(shift(end, 1)), previousFrom: absoluteDay(shift(start, -length)),
    previousStart: shift(start, -length), previousEnd: shift(start, -1),
    clock: enumValue(read('clock'), ['published', 'collected'] as const) ?? 'published',
    bucket: enumValue(read('bucket'), Object.keys(intelligenceBuckets) as (keyof typeof intelligenceBuckets)[]) ?? 'week',
    timeline: enumValue(read('timeline'), ['volume', 'source', 'sentiment', 'topic'] as const) ?? 'volume',
    // Links saved before YouTube had its own type ask for YouTube posts.
    kind: kind === 'post' && read('source') === 'youtube' ? 'video' as const : kind,
    source: read('source')?.match(/^[a-z0-9_-]{1,60}$/)?.[0],
    account: read('account')?.match(/^\d{5,30}$/)?.[0],
    /** One of the brand's own Instagram posts, to read the comments on it. */
    post: read('post')?.match(/^\d{5,30}$/)?.[0],
    /** What people did on the brand's Instagram handle. `comments` is comments and replies together. */
    interaction: enumValue(read('interaction'), Object.keys(intelligenceInteractions) as (keyof typeof intelligenceInteractions)[]),
    country: read('country')?.match(/^(?:[a-z]{2}|unknown)$/)?.[0],
    /** Where an item belongs, read from its text, publisher or language. `other` is every known country but the home one, and `all`
     * keeps everything. When it is not set, the brand decides (defaultMarket in lib/markets). */
    market: read('market')?.match(/^(?:[a-z]{2}|unknown|other|all|declared|inferred|targeting|aimed|conflict)$/)?.[0],
    basis: enumValue(read('basis'), ['text', 'publisher', 'language', 'assumed', 'manual', 'channel', 'inferred', 'targeting', 'aimed', 'checked'] as const),
    author: read('author')?.trim().slice(0, 240) || undefined,
    language: read('language')?.match(/^(?:[a-z]{2,3}(?:-[a-z]{2,8})?|unknown)$/)?.[0],
    sentiment: enumValue(read('sentiment'), intelligenceSentiments),
    aspect: enumValue(read('aspect'), ['positive', 'negative'] as const),
    community: read('community')?.trim().slice(0, 240) || undefined,
    theme: enumValue(read('theme'), themeIds),
    topic: read('topic')?.trim().slice(0, 100) || undefined,
    format: enumValue(read('format'), formats),
    campaign: positiveId(read('campaign')),
    q: read('q')?.trim().slice(0, 180) || undefined,
  };
}

export type IntelligenceScope = ReturnType<typeof intelligenceScope>;
export const intelligenceFilterKeys = ['kind', 'source', 'account', 'interaction', 'post', 'market', 'basis', 'country', 'language', 'author', 'sentiment', 'theme', 'topic', 'community', 'aspect', 'format', 'campaign', 'q'] as const;

export function intelligenceHref(path: string, scope: IntelligenceScope, overrides: Record<string, string | number | undefined> = {}) {
  const values: Record<string, string | number | undefined> = {
    rs: '1', brand: scope.brand, period: scope.period, clock: scope.clock, bucket: scope.bucket, timeline: scope.timeline,
    start: scope.period === 'custom' ? scope.start : undefined, end: scope.period === 'custom' ? scope.end : undefined,
    ...Object.fromEntries(intelligenceFilterKeys.map((key) => [key, scope[key]])), source: scope.source ?? '', ...overrides,
  };
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value !== undefined) query.set(key, String(value));
  return query.size ? `${path}?${query}` : path;
}

export function bucketDates(scope: IntelligenceScope, bucket: string) {
  if (!calendarDay(bucket)) return { from: scope.start, to: scope.end };
  let end = shift(bucket, scope.bucket === 'week' ? 6 : 0);
  if (scope.bucket === 'month') {
    const next = date(bucket);
    next.setUTCMonth(next.getUTCMonth() + 1);
    end = shift(next.toISOString().slice(0, 10), -1);
  }
  return { from: bucket < scope.start ? scope.start : bucket, to: end > scope.end ? scope.end : end };
}
