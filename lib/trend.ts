import type { BrandPulseRow } from '@/lib/intelligence-query';
import type { IntelligenceScope } from '@/lib/intelligence-scope';

type Value = { items: number; previous: number | null; net: number | null; interactions: number | null; followers?: number | null };
export type TrendSeries = { key: string; label: string; color: string };
export type TrendPoint = { key: string; label: string; title: string; values: Record<string, Value>; hrefs: Record<string, string> };

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const IST = 330 * 60_000;
const dayLabel = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const dayTitle = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/**
 * Line up each slot of the period with the same slot of the previous one. A single day uses hours,
 * anything longer uses days. Future hours of today are left out instead of being drawn as zero.
 */
export function trendPoints(scope: Pick<IntelligenceScope, 'from' | 'to' | 'previousFrom' | 'start' | 'end'>,
  series: { key: string; rows: BrandPulseRow[]; href: (from: string, to: string) => string; /** False when the earlier period was not fully collected, so it is left blank. */ compared?: boolean }[], now = new Date()): TrendPoint[] {
  const hourly = scope.start === scope.end;
  const step = hourly ? HOUR : DAY;
  const start = Date.parse(scope.from);
  const offset = start - Date.parse(scope.previousFrom);
  const slotKey = (time: number) => new Date(time + IST).toISOString().slice(0, hourly ? 13 : 10).replace('T', ' ');
  const totals = series.map(({ key, href, rows, compared = true }) => {
    const bySlot = new Map<string, BrandPulseRow[]>();
    for (const row of rows) bySlot.set(row.label, [...bySlot.get(row.label) ?? [], row]);
    return { key, href, bySlot, compared };
  });
  const sum = (rows: BrandPulseRow[], field: 'items' | 'previous' | 'positive' | 'neutral' | 'mixed' | 'negative') =>
    rows.reduce((total, row) => total + Number(row[field]), 0);
  const points: TrendPoint[] = [];
  for (let time = start; time < Math.min(Date.parse(scope.to), now.getTime()); time += step) {
    const local = new Date(time + IST);
    const hour = `${String(local.getUTCHours()).padStart(2, '0')}:00`;
    const point: TrendPoint = { key: slotKey(time), label: hourly ? hour : dayLabel.format(local),
      title: hourly ? `${dayTitle.format(local)}, ${hour} IST` : dayTitle.format(local), values: {}, hrefs: {} };
    for (const { key, href, bySlot, compared } of totals) {
      const rows = bySlot.get(slotKey(time)) ?? [];
      const classified = sum(rows, 'positive') + sum(rows, 'neutral') + sum(rows, 'mixed') + sum(rows, 'negative');
      const measured = rows.filter(({ interactions }) => interactions != null);
      point.values[key] = {
        items: sum(rows, 'items'), previous: compared ? sum(bySlot.get(slotKey(time - offset)) ?? [], 'previous') : null,
        net: classified ? 100 * (sum(rows, 'positive') - sum(rows, 'negative')) / classified : null,
        interactions: measured.length ? measured.reduce((total, row) => total + Number(row.interactions), 0) : null,
      };
      point.hrefs[key] = href(new Date(time).toISOString(), new Date(time + step).toISOString());
    }
    points.push(point);
  }
  return points;
}
