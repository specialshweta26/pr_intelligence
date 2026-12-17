'use client';

import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { instagramFormatLabels, type InstagramFormat } from '@/lib/instagram-formats';
import type { InstagramFormatWeek } from '@/lib/instagram-format-report';

const colors = { image: '#38bdf8', reel: '#a78bfa', video: '#34d399', carousel: '#fbbf24', unknown: '#94a3b8' };
const formats = Object.keys(instagramFormatLabels) as InstagramFormat[];
const metrics = { posts: 'Posts', likes: 'Likes', comments: 'Comments' } as const;
type Metric = keyof typeof metrics;
const tick = { fill: '#94a3b8', fontSize: 11 };
const shortDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const number = new Intl.NumberFormat('en-IN');
const compact = new Intl.NumberFormat('en-IN', { notation: 'compact' });

export function InstagramFormatTrend({ rows, weeks }: { rows: InstagramFormatWeek[]; weeks: string[] }) {
  const [metric, setMetric] = useState<Metric>('posts');
  if (!rows.length) return <p className="text-sm text-slate-400">No posts in this period.</p>;

  const byWeek = new Map(rows.map((row) => [`${row.week}:${row.format}`, row]));
  const bars = weeks.map((week) => ({
    week,
    ...Object.fromEntries(formats.map((format) => [
      format, byWeek.get(`${week}:${format}`)?.[metric] ?? (metric === 'posts' ? 0 : null),
    ])),
  }));

  return (
    <>
      <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Metric">
        {(Object.keys(metrics) as Metric[]).map((key) => (
          <button key={key} type="button" aria-pressed={metric === key} onClick={() => setMetric(key)}
            className={`rounded-md border px-3 py-1.5 text-xs ${metric === key ? 'border-sky-500/50 bg-sky-500/15 text-sky-200' : 'border-white/10 text-slate-300'}`}>
            {metrics[key]}
          </button>
        ))}
      </div>
      {rows.some((row) => row[metric] !== null) ? (
        <ResponsiveContainer width="100%" height={235}>
          <BarChart data={bars}>
            <CartesianGrid strokeDasharray="3 3" stroke="#23304b" vertical={false} />
            <XAxis dataKey="week" tickFormatter={(date) => shortDate.format(new Date(date))}
              tick={tick} axisLine={false} tickLine={false} minTickGap={18} />
            <YAxis tickFormatter={(n) => compact.format(n)} tick={tick} axisLine={false} tickLine={false} allowDecimals={false} width={48} />
            <Tooltip labelFormatter={(date) => `Week of ${shortDate.format(new Date(String(date)))}`}
              formatter={(value) => number.format(Number(value))}
              contentStyle={{ backgroundColor: '#16203c', border: '1px solid #1e2a4a', borderRadius: 8, fontSize: 12 }}
              cursor={{ fill: '#ffffff08' }} />
            <Legend formatter={(name) => <span className="text-xs text-slate-300">{name}</span>} />
            {formats.map((format) => <Bar key={format} dataKey={format} name={instagramFormatLabels[format]} fill={colors[format]} stackId="format" />)}
          </BarChart>
        </ResponsiveContainer>
      ) : <p className="text-sm text-slate-400">Meta returned no {metrics[metric].toLowerCase()} for these posts.</p>}
      <details className="mt-3">
        <summary className="cursor-pointer text-sm text-sky-300">Weekly counts by format</summary>
        <div className="mt-2 max-h-96 overflow-auto">
          <table className="w-full text-left text-xs text-slate-300">
            <thead className="border-b border-white/10 text-slate-400"><tr>
              {['Week of (IST)', 'Format', 'Posts', 'Likes', 'Comments'].map((label) => <th key={label} scope="col" className="p-2">{label}</th>)}
            </tr></thead>
            <tbody>
              {rows.map((row) => <tr key={`${row.week}:${row.format}`} className="border-b border-white/5">
                <th scope="row" className="p-2 font-normal">{row.week}</th>
                <td className="p-2">{instagramFormatLabels[row.format]}</td>
                {[row.posts, row.likes, row.comments].map((value, index) => (
                  <td key={index} className="p-2 tabular-nums">{value === null ? '—' : number.format(value)}</td>
                ))}
              </tr>)}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}
