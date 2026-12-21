'use client';

import { useState } from 'react';
import Link from 'next/link';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { ChartEvent } from '@/lib/calendar';
import type { TrendPoint, TrendSeries } from '@/lib/trend';

const metricLabels = { items: 'Volume', net: 'Net sentiment', interactions: 'Interactions', followers: 'Followers' } as const;
type Metric = keyof typeof metricLabels;
const number = new Intl.NumberFormat('en-IN');
const compact = new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 });
const show = (value: number | null | undefined, metric: Metric) => value == null ? '—'
  : metric === 'net' ? `${value > 0 ? '+' : ''}${Math.round(value)}` : number.format(value);
const dayLabel = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const toggle = 'rounded-md px-2.5 py-1 text-xs transition';

/** Trend lines with a metric switch, series toggles, a previous-period overlay and evidence links for each point. */
export function TrendChart({ points, series, comparison, title, events = [], metrics = ['items', 'net', 'interactions'], labels, hint = 'Click any point to open the articles and posts behind it.' }: {
  points: TrendPoint[]; series: TrendSeries[]; title: string;
  /** The dates of the previous period, when Agilitas Brand Intelligence was already collecting then. */
  comparison?: string | null;
  metrics?: Metric[];
  /** Names for the metrics when the series are not items, such as “Posts” for a handle. */
  labels?: Partial<Record<Metric, string>>;
  hint?: string;
  /** Marked on the chart with a number that matches the list below it. */
  events?: ChartEvent[];
}) {
  const [metric, setMetric] = useState<Metric>('items');
  const [hidden, setHidden] = useState<string[]>([]);
  const [compare, setCompare] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const [showEvents, setShowEvents] = useState(true);
  // Events on one day share a marker. An hourly chart is all one day, so its events are only listed.
  const eventDays = [...new Set(showEvents ? events.map(({ day }) => day) : [])].map((day, index) => ({
    day, marker: index + 1, label: points.find((point) => point.key === day)?.label, events: events.filter((event) => event.day === day) }));
  const visible = series.filter(({ key }) => !hidden.includes(key));
  const overlay = compare && metric === 'items' && comparison;
  const data = points.map((point, index) => ({
    index, label: point.label,
    ...Object.fromEntries(series.flatMap(({ key }) => [[key, point.values[key]?.[metric] ?? null], [`${key}:before`, point.values[key] ? point.values[key].previous : 0]])),
  }));
  // Days without a reading are gaps, so each reading is marked and joined to the next.
  const sparse = metric === 'net' || metric === 'followers';
  const open = selected === null ? null : points[selected];
  const empty = !points.some((point) => visible.some(({ key }) => metric === 'items' ? point.values[key]?.items : point.values[key]?.[metric] != null));

  return <section className="panel p-4" aria-label={title}>
    <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
      <h2 className="font-semibold">{title}</h2>
      {metrics.length > 1 && <div role="group" aria-label="Metric" className="flex gap-0.5 rounded-lg bg-white/5 p-0.5">
        {metrics.map((key) => <button key={key} type="button" aria-pressed={metric === key} onClick={() => setMetric(key)}
          className={`${toggle} ${metric === key ? 'bg-sky-500/25 text-sky-100' : 'text-slate-400 hover:text-slate-200'}`}>{labels?.[key] ?? metricLabels[key]}</button>)}
      </div>}
      <div className="ml-auto flex flex-wrap items-center gap-3 text-xs text-slate-400">
        {comparison !== undefined && <label title={comparison ? undefined : 'Agilitas Brand Intelligence was not collecting yet during the previous period.'} className={`inline-flex items-center gap-1.5 ${comparison && metric === 'items' ? 'cursor-pointer' : 'opacity-50'}`}>
          <input type="checkbox" checked={Boolean(overlay)} disabled={!comparison || metric !== 'items'} onChange={(event) => setCompare(event.target.checked)} />
          {comparison ? 'Compare with previous period' : 'No earlier data to compare'}
        </label>}
        {events.length > 0 && <label className="inline-flex cursor-pointer items-center gap-1.5">
          <input type="checkbox" checked={showEvents} onChange={(event) => setShowEvents(event.target.checked)} />Events
        </label>}
        <button type="button" aria-pressed={table} onClick={() => setTable((on) => !on)} className="text-sky-300 hover:underline">{table ? 'Show chart' : 'Show table'}</button>
      </div>
    </div>
    <div role="group" aria-label="Series" className="mb-2 flex flex-wrap gap-1">
      {series.map(({ key, label, color }) => {
        const on = !hidden.includes(key);
        return <button key={key} type="button" aria-pressed={on}
          onClick={() => setHidden((keys) => on ? [...keys, key] : keys.filter((entry) => entry !== key))}
          className={`inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs hover:bg-white/5 ${on ? 'text-slate-200' : 'text-slate-500 line-through'}`}>
          <span className="h-0.5 w-3.5 rounded" style={{ background: on ? color : '#475569' }} />{label}
        </button>;
      })}
    </div>
    {table ? <div className="max-h-72 overflow-auto">
      <table className="w-full text-left text-xs">
        <thead className="sticky top-0 bg-[var(--panel)] text-slate-400"><tr><th scope="col" className="py-1.5 pr-3">Time (IST)</th>
          {visible.map(({ key, label }) => <th key={key} scope="col" className="px-3 text-right">{label}</th>)}</tr></thead>
        <tbody>{points.map((point) => <tr key={point.key} className="border-t border-white/5">
          <th scope="row" className="py-1.5 pr-3 font-normal text-slate-300">{point.title}</th>
          {visible.map(({ key }) => <td key={key} className="px-3 text-right tabular-nums">
            {point.values[key]?.items ? <Link href={point.hrefs[key]} className="text-sky-300 hover:underline">{show(point.values[key][metric], metric)}</Link>
              : show(point.values[key]?.[metric], metric)}
          </td>)}
        </tr>)}</tbody>
      </table>
    </div> : empty ? <p className="py-20 text-center text-sm text-slate-400">{metric === 'items' ? 'Nothing was published in this period for the selected series.' : 'No readings in this period for the selected series.'}</p>
      : <>
        <ResponsiveContainer width="100%" height={250}>
          <LineChart data={data} margin={{ top: 20, right: 10, bottom: 0, left: 0 }} style={{ cursor: 'pointer' }}
            onClick={(state) => { const index = Number(state?.activeTooltipIndex); if (state?.activeTooltipIndex != null && points[index]) setSelected(index); }}>
            <CartesianGrid stroke="#1e2a4a" vertical={false} />
            <XAxis dataKey="label" tick={{ fill: '#94a3b8', fontSize: 11 }} axisLine={false} tickLine={false} minTickGap={28} />
            <YAxis width={44} tick={{ fill: '#94a3b8', fontSize: 11 }} axisLine={false} tickLine={false} allowDecimals={false}
              domain={metric === 'net' ? [-100, 100] : metric === 'followers' ? ['auto', 'auto'] : [0, 'auto']} tickFormatter={(value: number) => compact.format(value)} />
            <Tooltip cursor={{ stroke: '#64748b' }} content={({ active, payload }) => {
              const point = active ? points[Number(payload?.[0]?.payload?.index)] : undefined;
              if (!point) return null;
              return <div className="rounded-lg border border-[var(--border)] bg-[var(--panel-2)] px-3 py-2 text-xs shadow-xl">
                <p className="mb-1 text-slate-400">{point.title}</p>
                {visible.map(({ key, label, color }) => <p key={key} className="flex items-center gap-2">
                  <span className="h-0.5 w-3 rounded" style={{ background: color }} />
                  <strong className="tabular-nums text-slate-100">{show(point.values[key]?.[metric], metric)}</strong>
                  <span className="text-slate-300">{label}{overlay ? ` · ${point.values[key]?.previous == null ? 'not collected' : number.format(point.values[key].previous)} before` : ''}</span>
                </p>)}
                {eventDays.find(({ day }) => day === point.key)?.events.map((event) => <p key={event.id} className="mt-1 max-w-64 text-amber-200">{event.label}: {event.title}</p>)}
                <p className="mt-1 text-slate-400">Click for the sources</p>
              </div>;
            }} />
            {eventDays.map(({ day, marker, label }) => label && <ReferenceLine key={day} x={label} stroke="#fbbf24" strokeOpacity={0.6} strokeDasharray="2 3"
              label={{ value: marker, position: 'top', fill: '#fcd34d', fontSize: 11 }} />)}
            {overlay && visible.map(({ key, color }) => <Line key={`${key}:before`} dataKey={`${key}:before`} stroke={color} strokeOpacity={0.5}
              strokeWidth={1.5} strokeDasharray="5 4" dot={false} activeDot={false} isAnimationActive={false} />)}
            {visible.map(({ key, color }) => <Line key={key} dataKey={key} stroke={color} strokeWidth={2} strokeLinecap="round"
              connectNulls={sparse} dot={sparse ? { r: 2.5, fill: color, strokeWidth: 0 } : false}
              activeDot={{ r: 5, stroke: '#10172e', strokeWidth: 2 }} isAnimationActive={false} />)}
          </LineChart>
        </ResponsiveContainer>
        <div aria-live="polite" className="mt-2 flex min-h-8 flex-wrap items-center gap-2 border-t border-white/5 pt-2 text-xs text-slate-400">
          {open ? <><span className="font-medium text-slate-200">{open.title}</span>
            {visible.filter(({ key }) => open.values[key]?.items).map(({ key, label, color }) => <Link key={key} href={open.hrefs[key]}
              className="inline-flex items-center gap-1.5 rounded-full bg-white/5 px-2.5 py-1 text-slate-200 hover:bg-sky-500/15 hover:text-sky-200">
              <span className="size-2 rounded-full" style={{ background: color }} />{label}: {number.format(open.values[key].items)} items →</Link>)}
            {!visible.some(({ key }) => open.values[key]?.items) && <span>No items.</span>}
          </> : overlay ? `Dashed lines show ${comparison}.` : hint}
        </div>
      </>}
    {eventDays.length > 0 && <ol aria-label="Events in this period" className="mt-2 max-h-40 space-y-1 overflow-y-auto border-t border-white/5 pt-2 text-xs">
      {eventDays.flatMap(({ day, marker, label, events: onDay }) => onDay.map((event) => <li key={event.id} className="flex gap-2">
        <span className="w-4 shrink-0 text-right tabular-nums text-amber-300">{label ? marker : ''}</span>
        <span className="w-14 shrink-0 text-slate-400">{dayLabel.format(new Date(day))}</span>
        <span className="w-24 shrink-0 text-slate-400">{event.label}</span>
        <Link href={event.href} title="Open what was published that day" className="text-slate-200 hover:text-sky-300 hover:underline">{event.title}</Link>
      </li>))}
    </ol>}
  </section>;
}
