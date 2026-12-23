import Link from 'next/link';
import { HiddenFields, RelationForm } from '@/app/media/relation-form';
import { dayName, stamp } from '@/app/youtube/parts';
import { fmt, link, Section } from '@/components/insight-kit';
import { shift, type resultDays } from '@/lib/campaign-planner';
import { LEAST, type Effect, type Verdict } from '@/lib/marketing/effect';
import { rupees } from '@/lib/marketing/metrics';
import type { SalesRead } from '@/lib/marketing/sources';
import { readEffect } from './marketing-actions';

type Span = NonNullable<ReturnType<typeof resultDays>>;
const TITLES: Record<Verdict, string> = { better: 'Sold better than every similar product', same: 'No clear difference from similar products', worse: 'Sold worse than every similar product', few: 'Too little to judge', batch: 'Cannot be judged: most sales fall on one day' };
const points = (share: number | null) => share === null ? '—' : `${share >= 1 ? '+' : ''}${Math.round(100 * (share - 1))}%`;
const change = (now: number, before: number) => before < LEAST.each ? '—' : points(now / before);

/** Whether the promoted product sold better than similar ones that had no campaign. */
export function DidItWork({ name, effect, read, span, ids, mayRead }: { name: string; effect: Effect | null; read: SalesRead | null; span: Span; ids: { projectId: number; id: number }; mayRead: boolean }) {
  const button = mayRead ? <RelationForm action={readEffect} label={read ? 'Read the sales again' : 'Read the sales'} secondary className="space-y-1"><HiddenFields fields={ids} /></RelationForm> : null;
  if (!effect || !read) return <Section title="Did it work?"><p className="mb-3 text-sm text-slate-300">Compares the sales of {name} with similar products that had no campaign, before, during and after. Reading them from Sales & Stock takes up to a minute for a long campaign.</p>{button ?? <p className="text-sm text-slate-400">Someone with the analyst role has to read the sales first.</p>}</Section>;
  const { during, after } = read.spans;
  const behind = during.end !== span.during.end || Boolean(span.after) !== Boolean(after);
  const peak = read.peaks.toSorted((a, b) => b.share - a.share)[0];
  const { verdict, similar, beaten, expected, extra } = effect;
  const why = verdict === 'few' ? `It takes at least ${LEAST.product} units sold before the campaign and ${LEAST.similar} similar products with ${LEAST.each} units each. ${name} sold ${fmt(effect.before)}, and ${fmt(similar.length)} similar products qualify.`
    : verdict === 'batch' ? `${Math.round(100 * peak.share)}% of the brand’s sales in one of the periods are dated ${dayName(peak.day)}. Orders were probably recorded together, so the days cannot be compared.`
    : `${name} sold ${fmt(effect.during)} units during the campaign. Had it moved like the typical similar product, it would have sold about ${fmt(Math.round(expected!))}. That is ${fmt(Math.abs(extra!))} ${extra! >= 0 ? 'more' : 'fewer'}. It did better than ${beaten} of ${similar.length}.`;
  const rows: [string, string[]][] = [[name, [fmt(effect.before), fmt(effect.during), change(effect.during, effect.before), ...effect.after === null ? [] : [fmt(effect.after), change(effect.after, effect.before)]]],
    ...similar.length ? [[`Typical change of ${similar.length} similar products`, ['', '', points(effect.typical), ...after ? ['', points(effect.typicalAfter)] : []]] as [string, string[]]] : []];
  return <Section title="Did it work?" note={`Units sold, from Sales & Stock, read ${stamp.format(new Date(read.readAt))} IST${span.running ? '. The campaign is still running' : ''}.`} action={button}>
    <p className={`text-base font-medium ${verdict === 'better' ? 'text-emerald-300' : verdict === 'worse' ? 'text-amber-200' : 'text-slate-100'}`}>{TITLES[verdict]}{span.running && verdict !== 'few' && verdict !== 'batch' ? ', so far' : ''}</p>
    <p className="mt-1 max-w-3xl text-sm text-slate-300">{why}</p>
    {behind && <p className="mt-2 text-sm text-amber-200">These figures end on {dayName((after ?? during).end)}. Read the sales again to bring them up to date.</p>}
    <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[480px] text-sm"><thead className="border-b border-white/10 text-xs text-slate-400"><tr>{['Units sold', 'Before', 'During', 'Change', ...after ? ['After', 'Change'] : []].map((text, i) => <th key={i} scope="col" className={`py-2 font-medium ${i ? 'px-2 text-right' : 'w-2/5 text-left'}`}>{text}</th>)}</tr></thead>
      <tbody className="divide-y divide-white/5">{rows.map(([label, cells]) => <tr key={label}><th scope="row" className="py-1.5 text-left font-normal text-slate-300">{label}</th>{cells.map((text, i) => <td key={i} className="px-2 text-right tabular-nums">{text}</td>)}</tr>)}</tbody></table></div>
    {similar.length > 0 && <details className="mt-3 text-sm"><summary className="cursor-pointer text-sky-300">Which products it was compared with</summary>
      <p className="mt-2 text-xs text-slate-400">Same category, half to twice the price, no campaign of their own in these days, and the closest in sales before it.</p>
      <ul className="mt-1 space-y-1 text-slate-300">{similar.map((other) => <li key={`${other.name}|${other.price}`}>{other.name} <span className="text-xs text-slate-400">{rupees(other.price)} · {fmt(other.before)} before, {fmt(other.during)} during ({change(other.during, other.before)})</span></li>)}</ul></details>}
    <p className="mt-4 text-xs text-slate-500">Not a proof. About 1 in 10 products without any campaign also pass this test by chance. Discounts, ads and stock that ran out can move sales too. All shops and online stores in Sales & Stock are counted, less returns.</p>
  </Section>;
}

/** Where the comparison will be, for a campaign that has not started. */
export const NotYet = ({ start, href }: { start: string | null; href: string }) => <Section title="Did it work?"><p className="text-sm text-slate-400">{start ? `Can be checked from ${dayName(shift(start, 1))}, the day after the campaign starts.` : <>Set the first and last day under <Link href={href} className={link}>the brief</Link>. The product’s sales are then compared with similar products that had no campaign.</>}</p></Section>;
