'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import { outletCategories, outletTiers } from '@/lib/outlet-options';
import { buttonClass, fieldClass } from '../relation-styles';
import { saveOutlets } from './actions';

export type OutletRow = {
  key: string; name: string; tier: string; category: string; audience: string; audienceSource: string;
  pagesPerVisit: string; indiaShare: string; bounceRate: string; visitDuration: string; uniqueVisitors: string; domain: string;
  /** Potential reach of one article, and how it was worked out. */ views: string; detail: string;
  coverage: { brand: string; count: number; href: string }[];
};
const fields = ['domain', 'tier', 'category', 'audience', 'audienceSource', 'pagesPerVisit', 'bounceRate', 'visitDuration', 'uniqueVisitors', 'indiaShare'] as const;
/** “1,000” and “1000” are the same audience. */
const plain = (field: typeof fields[number], value: string) => field === 'audience' || field === 'uniqueVisitors' ? value.replace(/[,\s]/g, '') : value.trim();
type Values = Record<typeof fields[number], string>;

export function OutletForm({ rows, editable }: { rows: OutletRow[]; editable: boolean }) {
  const [edits, setEdits] = useState<Record<string, Partial<Values>>>({});
  const [search, setSearch] = useState('');
  const [unrated, setUnrated] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; msg: string } | null>(null);
  const [pending, start] = useTransition();
  const changed = rows.filter((row) => fields.some((field) => plain(field, edits[row.key]?.[field] ?? row[field]) !== plain(field, row[field])));
  const visible = rows.filter((row) => row.name.toLowerCase().includes(search.trim().toLowerCase()) && (!unrated || !row.tier));

  function save() {
    start(async () => {
      try {
        // Edits are kept after a save. They equal the stored values by then, so they no longer count as changes.
        setResult(await saveOutlets(changed.map(({ key, name, ...row }) =>
          ({ name, ...Object.fromEntries(fields.map((field) => [field, row[field]])), ...edits[key] }))));
      } catch {
        setResult({ ok: false, msg: 'Could not save. Check your connection and try again.' });
      }
    });
  }

  return <form onSubmit={(event) => { event.preventDefault(); save(); }}>
    <div className="mb-3 flex flex-wrap items-center gap-3">
      <input type="search" aria-label="Find an outlet" placeholder="Find an outlet" value={search} onChange={(event) => setSearch(event.target.value)} className={`${fieldClass} max-w-56`} />
      <label className="inline-flex items-center gap-1.5 text-xs text-slate-300"><input type="checkbox" checked={unrated} onChange={(event) => setUnrated(event.target.checked)} />No tier yet</label>
      <div className="ml-auto flex items-center gap-3">
        {result && !(result.ok && changed.length) && <p role={result.ok ? 'status' : 'alert'} className={`text-xs ${result.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{result.msg}</p>}
        {editable && <button type="submit" disabled={pending || !changed.length} className={buttonClass}>{pending ? 'Saving…' : changed.length ? `Save ${changed.length} changed` : 'Save'}</button>}
      </div>
    </div>
    <div className="panel overflow-x-auto p-4"><table className="w-full min-w-[1660px] text-left text-sm">
      <thead className="border-b border-white/10 text-xs text-slate-400"><tr>
        <th scope="col" className="py-2 pr-3 font-medium">Outlet</th><th scope="col" className="px-2 font-medium">Articles</th><th scope="col" className="w-40 px-2 font-medium">Website</th><th scope="col" className="min-w-32 px-2 font-medium">Tier</th>
        <th scope="col" className="w-44 px-2 font-medium">Category</th><th scope="col" className="w-36 px-2 font-medium">Monthly audience</th><th scope="col" className="w-48 px-2 font-medium">Audience source</th>
        <th scope="col" className="w-24 px-2 font-medium">Pages per visit</th><th scope="col" className="w-24 px-2 font-medium">Bounce rate %</th>
        <th scope="col" className="w-28 px-2 font-medium">Avg visit duration</th><th scope="col" className="w-32 px-2 font-medium">Unique visitors (if measured)</th>
        <th scope="col" className="w-24 px-2 font-medium">India share %</th><th scope="col" className="w-44 pl-2 font-medium">Potential reach per article</th>
      </tr></thead>
      <tbody className="divide-y divide-white/5">{visible.map((row) => {
        const value = (field: keyof Values) => edits[row.key]?.[field] ?? row[field];
        const control = (field: keyof Values) => ({ value: value(field), disabled: !editable, className: `${fieldClass} disabled:opacity-70`,
          onChange: (event: { target: { value: string } }) => { const next = event.target.value; setEdits((all) => ({ ...all, [row.key]: { ...all[row.key], [field]: next } })); } });
        return <tr key={row.key}>
          <th scope="row" className="py-2 pr-3 font-medium">{row.name}</th>
          <td className="px-2 text-xs text-slate-400">{row.coverage.length ? row.coverage.map(({ brand, count, href }) =>
            <Link key={brand} href={href} aria-label={`${count} articles about ${brand} in ${row.name}`} className="mr-2 inline-block whitespace-nowrap text-sky-300 hover:underline">{brand} {count}</Link>) : 'None in this period'}</td>
          <td className="px-2"><input aria-label={`Website of ${row.name}`} placeholder="livemint.com" maxLength={120} {...control('domain')} /></td>
          <td className="px-2"><select aria-label={`Tier of ${row.name}`} {...control('tier')}><option value="">Not set</option>
            {Object.entries(outletTiers).map(([tier, label]) => <option key={tier} value={tier}>{label}</option>)}</select></td>
          <td className="px-2"><select aria-label={`Category of ${row.name}`} {...control('category')}><option value="">Not set</option>
            {outletCategories.map((category) => <option key={category}>{category}</option>)}</select></td>
          <td className="px-2"><input aria-label={`Monthly audience of ${row.name}`} inputMode="numeric" maxLength={16} {...control('audience')} /></td>
          <td className="px-2"><input aria-label={`Source of the audience of ${row.name}`} placeholder={value('audience') ? 'Where is it from?' : ''} maxLength={200} {...control('audienceSource')} /></td>
          <td className="px-2"><input aria-label={`Pages per visit on ${row.name}`} inputMode="decimal" maxLength={6} {...control("pagesPerVisit")} /></td>
          <td className="px-2"><input aria-label={`Bounce rate of ${row.name}, in percent`} inputMode="decimal" maxLength={6} {...control('bounceRate')} /></td>
          <td className="px-2"><input aria-label={`Average visit duration on ${row.name}`} placeholder="00:04:12" maxLength={8} {...control('visitDuration')} /></td>
          <td className="px-2"><input aria-label={`Measured unique monthly visitors of ${row.name}`} placeholder="Visits ÷ 3.7–5.4" maxLength={16} {...control('uniqueVisitors')} /></td>
          <td className="px-2"><input aria-label={`Share of ${row.name} visits from India, in percent`} inputMode="decimal" placeholder="100" maxLength={6} {...control('indiaShare')} /></td>
          <td className="pl-2 text-xs text-slate-300" title={row.detail || undefined}>{row.views}</td>
        </tr>;
      })}</tbody>
    </table>
    {!visible.length && <p className="py-8 text-center text-sm text-slate-400">No outlets match.</p>}</div>
  </form>;
}
