'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

type Series = { key: string; label: string; color: string };
export type DailyView = { id: string; label: string; series: Series[]; note?: string; /** A click on a day opens the link of its row. */ opens?: boolean };
const number = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 });
const compact = new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 });
const shortDay = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const label = (day: string) => shortDay.format(new Date(`${day}T00:00:00Z`));
const show = (value: unknown) => typeof value === 'number' ? number.format(value) : '—';
const tick = { fill: '#94a3b8', fontSize: 11 };

/** One bar per day, with a switch between figures. The parts of a figure are stacked. */
export function InstagramDailyChart({ title, rows, views, note }: { title: string; note?: string; rows: { day: string; href?: string; counting?: boolean; values: Record<string, number | null | undefined> }[]; views: DailyView[] }) {
  const [chosen, setChosen] = useState(views[0].id);
  const [table, setTable] = useState(false);
  const view = views.find(({ id }) => id === chosen) ?? views[0];
  const router = useRouter();
  const hrefs = new Map(view.opens ? rows.flatMap(({ day, href }) => href ? [[day, href] as const] : []) : []);
  const data = rows.map(({ day, values }) => ({ day, ...values }));
  const counting = new Set(rows.flatMap((row) => row.counting && view.series.some(({ key }) => row.values[key] != null) ? [row.day] : []));
  const dayName = (day: string) => `${label(day)}${counting.has(day) ? ', still counting' : ''}`;
  const empty = !rows.some(({ values }) => view.series.some(({ key }) => values[key]));
  return <section className="panel p-4" aria-label={title}>
    <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
      <h2 className="font-semibold">{title}</h2>
      {views.length > 1 && <div role="group" aria-label="Figure" className="flex flex-wrap gap-0.5 rounded-lg bg-white/5 p-0.5">
        {views.map(({ id, label: name }) => <button key={id} type="button" aria-pressed={view.id === id} onClick={() => setChosen(id)}
          className={`rounded-md px-2.5 py-1 text-xs transition ${view.id === id ? 'bg-sky-500/25 text-sky-100' : 'text-slate-400 hover:text-slate-200'}`}>{name}</button>)}
      </div>}
      <button type="button" aria-pressed={table} onClick={() => setTable((on) => !on)} className="ml-auto text-xs text-sky-300 hover:underline">{table ? 'Show chart' : 'Show table'}</button>
    </div>
    {view.series.length > 1 && <ul className="mb-2 flex flex-wrap gap-3 text-xs text-slate-300">{view.series.map((series) =>
      <li key={series.key} className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: series.color }} />{series.label}</li>)}</ul>}
    {empty ? <p className="py-6 text-sm text-slate-400">Nothing recorded in this period.</p> : table ? <div className="max-h-72 overflow-auto"><table className="w-full text-sm">
      <thead className="text-xs text-slate-400"><tr><th scope="col" className="py-1 text-left font-medium">Day</th>{view.series.map((series) => <th key={series.key} scope="col" className="px-3 text-right font-medium">{series.label}</th>)}</tr></thead>
      <tbody className="divide-y divide-white/5">{rows.map(({ day, values }) => <tr key={day}><th scope="row" className="py-1 text-left font-normal">{hrefs.has(day) ? <Link href={hrefs.get(day)!} className="text-sky-300 hover:underline">{dayName(day)}</Link> : dayName(day)}</th>
        {view.series.map(({ key }) => <td key={key} className="px-3 text-right tabular-nums">{show(values[key])}</td>)}</tr>)}</tbody>
    </table></div> : <ResponsiveContainer width="100%" height={230}>
      <BarChart data={data} barCategoryGap={rows.length > 31 ? 1 : 3} className={hrefs.size ? 'cursor-pointer' : undefined}
        onClick={({ activeLabel }) => { const href = hrefs.get(String(activeLabel)); if (href) router.push(href); }}>
        <CartesianGrid stroke="#23304b" vertical={false} />
        <XAxis dataKey="day" tickFormatter={label} tick={tick} axisLine={false} tickLine={false} minTickGap={18} />
        <YAxis tickFormatter={(value) => compact.format(value)} tick={tick} axisLine={false} tickLine={false} width={52} />
        <Tooltip labelFormatter={(day) => dayName(String(day))} formatter={(value) => show(value)} cursor={{ fill: '#ffffff08' }}
          contentStyle={{ backgroundColor: '#16203c', border: '1px solid #1e2a4a', borderRadius: 8, fontSize: 12 }} labelStyle={{ color: '#e2e8f0' }} itemStyle={{ color: '#e2e8f0' }} />
        {view.series.map(({ key, label: name, color }, index) => <Bar key={key} dataKey={key} name={name} stackId="day" fill={color} stroke="#0f172a" strokeWidth={view.series.length > 1 ? 1 : 0}
          maxBarSize={36} radius={index === view.series.length - 1 ? [4, 4, 0, 0] : 0} isAnimationActive={false}>
          {rows.map(({ day }) => <Cell key={day} fillOpacity={counting.has(day) ? 0.4 : 1} />)}</Bar>)}
      </BarChart>
    </ResponsiveContainer>}
    {counting.size > 0 && <p className="mt-2 text-xs text-slate-300">{table ? '' : 'Lighter bar: '}Meta is still counting {[...counting].map(label).join(', ')}, so the figure will rise.</p>}
    {hrefs.size > 0 && !empty && <p className="mt-2 text-xs text-slate-300">Click a {table ? 'day' : 'bar'} to see the ads of that day.</p>}
    {(view.note ?? note) && <p className="mt-2 text-xs text-slate-400">{view.note ?? note}</p>}
  </section>;
}
