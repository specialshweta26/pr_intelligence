import Link from 'next/link';
import { Count, Delta, ToneBar, fmt, link, signed } from '@/components/insight-kit';
import { netSentiment, type Tally } from '@/lib/portfolio';
import { themeLabel } from '@/lib/themes';

export const tab = (on: boolean) => `whitespace-nowrap rounded-lg px-3 py-1.5 text-sm ${on ? 'bg-sky-500/20 text-sky-200' : 'text-slate-400 hover:bg-white/5'}`;

export type SplitRow = { key: string; label: string; tally: Tally; themes: { id: string; items: number }[]; note?: React.ReactNode; labelHref?: string };

function share(items: number, total: number) {
  if (!total) return '—';
  const percent = 100 * items / total;
  return percent > 0 && percent < 1 ? '<1%' : `${Math.round(percent)}%`;
}

/** One row per market, language or channel, with volume, change, tone and leading themes. */
export function SplitTable({ name, rows, total, baseline, href }: {
  name: string; rows: SplitRow[]; total: number; baseline: boolean;
  href: (row: string, filters?: Record<string, string | undefined>) => string;
}) {
  return <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-sm">
    <thead className="border-b border-white/10 text-xs text-slate-400"><tr>
      <th scope="col" className="py-2 pr-3 text-left font-medium">{name}</th><th scope="col" className="px-3 text-right font-medium">Items</th>
      <th scope="col" className="px-3 text-right font-medium">Share</th>{baseline && <th scope="col" className="px-3 text-left font-medium">Change</th>}
      <th scope="col" className="w-44 px-3 text-left font-medium">Sentiment</th><th scope="col" className="px-3 text-right font-medium">Net</th>
      <th scope="col" className="pl-3 text-left font-medium">Main themes</th>
    </tr></thead>
    <tbody className="divide-y divide-white/5">{rows.map(({ key, label, tally, themes, note, labelHref }) => <tr key={key} className="align-top">
      <th scope="row" className="max-w-40 py-2 pr-3 text-left font-medium sm:max-w-none"><Link href={labelHref ?? href(key)} className={link}>{label}</Link>{note && <div className="mt-0.5 text-xs font-normal text-slate-400">{note}</div>}</th>
      <td className="px-3 py-2 text-right"><Count value={tally.items} href={href(key)} label={`${label} items`} /></td>
      <td className="px-3 py-2 text-right tabular-nums text-slate-300">{share(tally.items, total)}</td>
      {baseline && <td className="px-3 py-2"><Delta current={tally.items} previous={tally.previous} baseline /></td>}
      <td className="px-3 py-3"><ToneBar tally={tally} label={label} href={(sentiment) => href(key, { sentiment })} /></td>
      <td className="px-3 py-2 text-right tabular-nums">{signed(netSentiment(tally))}</td>
      <td className="py-2 pl-3"><div className="flex flex-wrap gap-1">{themes.slice(0, 3).map((theme) => <Link key={theme.id} href={href(key, { theme: theme.id })}
        className="rounded bg-white/5 px-2 py-0.5 text-xs text-slate-300 hover:text-sky-300">{themeLabel(theme.id)} {fmt(theme.items)}</Link>)}</div></td>
    </tr>)}</tbody>
  </table></div>;
}

/** Counts by row and column. Shading shows the share within a column, so a busy column cannot hide the others. */
export function SplitMatrix({ name, columns, rows, href, share = true }: {
  name: string; columns: { key: string; label: string }[]; share?: boolean;
  rows: { key: string; label: string; cells: (Pick<Tally, 'items' | 'positive' | 'negative'> | undefined)[] }[];
  href: (row: string, column: string) => string;
}) {
  const totals = columns.map((_, index) => Math.max(1, ...rows.map(({ cells }) => cells[index]?.items ?? 0)));
  const max = Math.max(...totals);
  return <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-sm">
    <thead className="text-xs text-slate-400"><tr><th scope="col" className="py-1.5 pr-3 text-left font-medium">{name}</th>
      {columns.map(({ key, label }) => <th key={key} scope="col" className="px-1 font-medium">{label}</th>)}</tr></thead>
    <tbody>{rows.map((row) => <tr key={row.key}>
      <th scope="row" className="max-w-52 truncate py-0.5 pr-3 text-left font-normal text-slate-200" title={row.label}>{row.label}</th>
      {row.cells.map((cell, index) => <td key={columns[index].key} className="p-0.5">
        {cell?.items ? <Link href={href(row.key, columns[index].key)} title={`${fmt(cell.positive)} positive · ${fmt(cell.negative)} negative`}
          aria-label={`${row.label}, ${columns[index].label}: ${fmt(cell.items)} items. Open the sources`}
          className="flex items-center justify-center gap-1.5 rounded-md py-1.5 tabular-nums text-slate-100 ring-sky-400/60 hover:ring-2"
          style={{ background: `rgba(57, 135, 229, ${0.08 + 0.5 * cell.items / (share ? totals[index] : max)})` }}>
          {fmt(cell.items)}{cell.negative > 0 && <span className="whitespace-nowrap text-xs text-red-300">{fmt(cell.negative)} neg</span>}</Link>
          : <span className="flex justify-center rounded-md bg-white/[0.02] py-1.5 text-slate-500">0</span>}
      </td>)}
    </tr>)}</tbody>
  </table></div>;
}
