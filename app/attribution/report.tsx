'use client';

import { useRef, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { Attribution, Group, Tally, Touch } from '@/lib/attribution';

type Side = 'first' | 'last';
type Metric = keyof Tally;
const GROUPS: Record<Group, [string, string]> = { Paid: ['Paid', '#3987e5'], Organic: ['Organic', '#199e70'], Direct: ['Direct', '#c98500'], Owned: ['Email / owned', '#d55181'], Unknown: ['Other', '#a78bfa'], none: ['Not traced', '#64748b'] };
const ORDER = Object.keys(GROUPS) as Group[];
const BUCKETS: Record<string, string> = { paid: 'Paid acquisition', organic_search: 'Organic search', organic_social: 'Organic social', referral: 'Referral', direct: 'Direct', owned: 'Email / owned', none: 'Not traced' };
const bucketName = (bucket: string) => BUCKETS[bucket] ?? bucket.replaceAll('_', ' ');
const BASIS: Record<string, string> = { checkout: 'Checkout attributes', shopify: 'Shopify’s source', utm: 'UTM tags', none: '—' };
const METRICS: Record<Metric, string> = { orders: 'Orders', newCustomers: 'New customers', revenue: 'Order value' };
const SIDES: Record<Side, string> = { first: 'First visit', last: 'Last visit' };
const number = new Intl.NumberFormat('en-IN');
const compact = new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 });
const when = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const day = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const share = (part: number, all: number) => all ? `${(part / all * 100).toFixed(part && part / all < 0.1 ? 1 : 0)}%` : '—';
const th = 'px-2 py-2 font-medium';

function Switch<K extends string>({ label, options, value, onChange }: { label: string; options: Record<K, string>; value: K; onChange: (value: K) => void }) {
  return <div role="group" aria-label={label} className="flex gap-0.5 rounded-lg bg-white/5 p-0.5">{(Object.keys(options) as K[]).map((key) => <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)}
    className={`rounded-md px-2.5 py-1 text-xs transition ${value === key ? 'bg-sky-500/25 text-sky-100' : 'text-slate-400 hover:text-slate-200'}`}>{options[key]}</button>)}</div>;
}

function Panel({ title, note, action, children }: { title: string; note?: string; action?: React.ReactNode; children: React.ReactNode }) {
  return <section className="panel min-w-0 p-4"><div className="mb-3 flex flex-wrap items-start justify-between gap-x-4 gap-y-2"><div><h2 className="font-semibold">{title}</h2>{note && <p className="mt-0.5 max-w-3xl text-xs text-slate-400">{note}</p>}</div>{action && <div className="flex flex-wrap items-center gap-2">{action}</div>}</div>{children}</section>;
}
const Dot = ({ group }: { group: Group }) => <span aria-hidden className="inline-block size-2 shrink-0 rounded-full" style={{ background: GROUPS[group][1] }} />;
const Channel = ({ touch }: { touch: Pick<Touch, 'bucket' | 'group'> }) => <span className="inline-flex items-center gap-1.5 whitespace-nowrap"><Dot group={touch.group} />{bucketName(touch.bucket)}</span>;

type Column<T> = { key: string; label: string; value: (row: T) => string | number | null; cell?: (row: T) => React.ReactNode; number?: boolean };
/** A table that sorts by any column and finds words in all of them. */
function Table<T>({ rows, columns, initial, label }: { rows: T[]; columns: Column<T>[]; initial: string; label: string }) {
  const [sort, setSort] = useState({ key: initial, down: true });
  const [words, setWords] = useState('');
  const [shown, setShown] = useState(50);
  const by = columns.find(({ key }) => key === sort.key)!;
  const wanted = words.trim().toLowerCase();
  const found = rows.filter((row) => !wanted || columns.some(({ value }) => String(value(row) ?? '').toLowerCase().includes(wanted)));
  const sorted = found.toSorted((a, b) => {
    const [x, y] = [by.value(a), by.value(b)];
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1; // unknown always comes last
    return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) * (sort.down ? -1 : 1);
  });
  return <div>
    <div className="mb-2 flex flex-wrap items-center gap-3 text-xs text-slate-400"><input type="search" value={words} onChange={(event) => setWords(event.target.value)} placeholder="Find in this table" aria-label={`Find in ${label}`} className="w-56 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-sm text-slate-100" />
      Showing {number.format(Math.min(shown, sorted.length))} of {number.format(sorted.length)}</div>
    <div className="overflow-x-auto"><table className="w-full min-w-[820px] text-sm"><thead className="border-b border-white/10 text-xs text-slate-400"><tr>{columns.map(({ key, label: name, number: right }) => <th key={key} scope="col" aria-sort={sort.key === key ? sort.down ? 'descending' : 'ascending' : 'none'} className={`${th} ${right ? 'text-right' : 'text-left'}`}>
      <button type="button" className="hover:text-slate-200" onClick={() => setSort({ key, down: sort.key === key ? !sort.down : Boolean(right) })}>{name}{sort.key === key && (sort.down ? ' ↓' : ' ↑')}</button></th>)}</tr></thead>
      <tbody className="divide-y divide-white/5">{sorted.slice(0, shown).map((row, index) => <tr key={index} className="align-top">{columns.map(({ key, cell, value, number: right }) => <td key={key} className={`px-2 py-2 ${right ? 'text-right tabular-nums' : 'text-slate-300'}`}>{cell ? cell(row) : value(row) || '—'}</td>)}</tr>)}</tbody></table></div>
    {!sorted.length && <p className="py-4 text-sm text-slate-400">Nothing matches.</p>}
    {sorted.length > shown && <button type="button" onClick={() => setShown(shown + 100)} className="mt-3 text-sm text-sky-300 hover:underline">Show more</button>}
  </div>;
}

export function Report({ data }: { data: Attribution }) {
  const { totals, currency } = data;
  const [side, setSide] = useState<Side>('last');
  const [metric, setMetric] = useState<Metric>('orders');
  const [table, setTable] = useState(false);
  const [bucket, setBucket] = useState<string | null>(null);
  const details = useRef<HTMLDivElement>(null);
  const cash = new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 0 });
  const show = (value: number, of: Metric = metric) => of === 'revenue' ? cash.format(value) : number.format(value);
  const sum = (key: Side, wanted: (group: Group) => boolean) => data[key].filter(({ group }) => wanted(group)).reduce((all, { orders }) => all + orders, 0);
  const [paid, unpaid] = [(key: Side) => sum(key, (group) => group === 'Paid'), (key: Side) => sum(key, (group) => group !== 'Paid' && group !== 'none')];
  const traced = totals.withJourney + totals.withCheckout;
  const groups = ORDER.filter((group) => group !== 'Unknown' || (['first', 'last'] as const).some((key) => data[key].some((row) => row.group === group)));
  const label = (at: string) => data.hourly ? at.slice(11, 16) : day.format(new Date(`${at.slice(0, 10)}T00:00:00Z`));
  const amount = (group: Group) => data.trend.reduce((all, point) => all + point[side][group][metric], 0);
  const whole = groups.reduce((all, group) => all + amount(group), 0);

  const bars = data.trend.map((point) => ({ label: label(point.at), partial: point.partial, ...Object.fromEntries(groups.map((group) => [group, point[side][group][metric]])) }));
  // Through one day the shares are of everything so far: single hours hold too few orders to compare.
  const lines = data.trend.map((point, index) => {
    const span = data.hourly ? data.trend.slice(0, index + 1) : [point];
    const of = (wanted: (group: Group) => boolean) => span.reduce((all, { [side]: split }) => all + groups.filter(wanted).reduce((part, group) => part + split[group][metric], 0), 0);
    const all = of(() => true);
    const part = (value: number) => all ? value / all * 100 : null;
    return { label: label(point.at), paid: part(of((group) => group === 'Paid')), unpaid: part(of((group) => group !== 'Paid' && group !== 'none')), none: part(of((group) => group === 'none')) };
  });
  const shares = [['unpaid', 'Unpaid', '#199e70'], ['paid', 'Paid', '#3987e5'], ['none', 'Not traced', '#94a3b8']] as const;
  const buckets = [...new Set([...data.last, ...data.first].map((row) => row.bucket))];
  const open = (next: string, at: Side = side) => { setBucket(next); setSide(at); details.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  const tick = { fill: '#94a3b8', fontSize: 11 };
  const tip = 'rounded-lg border border-[var(--border)] bg-[var(--panel-2)] px-3 py-2 text-xs shadow-xl';
  const cards = [
    ['Orders', number.format(totals.orders), cash.format(totals.revenue)],
    ['Traced', share(traced, totals.orders), `${number.format(totals.withJourney)} by Shopify visit, ${number.format(totals.withCheckout)} by checkout attributes`],
    ['Paid, first / last visit', `${share(paid('first'), totals.orders)} / ${share(paid('last'), totals.orders)}`, `${number.format(paid('first'))} / ${number.format(paid('last'))} orders`],
    ['Unpaid, first / last visit', `${share(unpaid('first'), totals.orders)} / ${share(unpaid('last'), totals.orders)}`, `${number.format(unpaid('first'))} / ${number.format(unpaid('last'))} orders`],
    ['New customers', number.format(totals.newCustomers), `${share(totals.newCustomers, totals.orders)} of orders`],
    ['Average order value', totals.orders ? cash.format(totals.revenue / totals.orders) : '—', totals.days === null ? 'Days to order: not known' : `${totals.days.toFixed(1)} days from first visit to order, where Shopify knows`],
  ];
  const inBucket = data.sources.filter((row) => row.touch === side && (!bucket || row.bucket === bucket));
  const orders = data.recent.filter((row) => !bucket || row[side].bucket === bucket);
  const visit = (key: Side): Column<Attribution['recent'][number]> => ({ key, label: SIDES[key], value: (row) => [bucketName(row[key].bucket), row[key].label, row[key].source, row[key].medium].join(' '), cell: (row) => <span title={row[key].reason}><Channel touch={row[key]} /><span className="block max-w-64 truncate text-xs text-slate-500">{[row[key].source, row[key].medium].filter(Boolean).join(' / ') || row[key].reason}</span></span> });

  return <div className="space-y-5">
    <section aria-label="Headline figures" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{cards.map(([name, value, note]) => <div key={name} className="panel p-4"><p className="text-xs font-medium text-slate-400">{name}</p><p className="mt-1 text-2xl font-semibold tabular-nums text-slate-100">{value}</p><p className="mt-0.5 text-xs text-slate-400">{note}</p></div>)}</section>

    <Panel title="Where orders come from" note={`Each ${data.hourly ? 'hour of the day' : 'day'}, by the ${side} visit.`} action={<><Switch label="Visit" options={SIDES} value={side} onChange={setSide} /><Switch label="Figure" options={METRICS} value={metric} onChange={setMetric} />
      <button type="button" aria-pressed={table} onClick={() => setTable(!table)} className="text-xs text-sky-300 hover:underline">{table ? 'Show charts' : 'Show table'}</button></>}>
      {!totals.orders || !data.trend.length ? <p className="py-12 text-center text-sm text-slate-400">No orders in this period.</p> : table ? <div className="max-h-96 overflow-auto"><table className="w-full min-w-[560px] text-sm"><thead className="text-xs text-slate-400"><tr><th scope="col" className={`${th} text-left`}>{data.hourly ? 'Hour (IST)' : 'Day (IST)'}</th>{groups.map((group) => <th key={group} scope="col" className={`${th} text-right`}>{GROUPS[group][0]}</th>)}</tr></thead>
        <tbody className="divide-y divide-white/5">{data.trend.map((point) => <tr key={point.at}><th scope="row" className="px-2 py-1.5 text-left font-normal text-slate-300">{label(point.at)}{point.partial && ' (so far)'}</th>{groups.map((group) => <td key={group} className="px-2 text-right tabular-nums">{show(point[side][group][metric])}</td>)}</tr>)}</tbody></table></div>
        : <div className="grid gap-6 xl:grid-cols-5">
          <div className="min-w-0 xl:col-span-3"><h3 className="text-sm font-medium">{METRICS[metric]} by channel</h3>
            <ul className="mb-2 mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-300">{groups.map((group) => <li key={group} className="inline-flex items-center gap-1.5"><Dot group={group} />{GROUPS[group][0]} <strong className="tabular-nums">{show(amount(group))}</strong></li>)}</ul>
            <ResponsiveContainer width="100%" height={260}><BarChart data={bars} margin={{ top: 8, right: 4, bottom: 0, left: 0 }}><CartesianGrid stroke="#1e2a4a" vertical={false} /><XAxis dataKey="label" tick={tick} axisLine={false} tickLine={false} minTickGap={20} /><YAxis width={48} tick={tick} axisLine={false} tickLine={false} allowDecimals={false} tickFormatter={(value: number) => compact.format(value)} />
              <Tooltip cursor={{ fill: '#ffffff0a' }} content={({ active, payload }) => active && payload?.length ? <div className={tip}><p className="mb-1 text-slate-400">{payload[0].payload.label}{payload[0].payload.partial && ', so far'}</p>{groups.map((group) => <p key={group} className="flex items-center gap-2 text-slate-300"><Dot group={group} />{GROUPS[group][0]} <strong className="ml-auto pl-3 tabular-nums text-slate-100">{show(Number(payload[0].payload[group]))}</strong></p>)}</div> : null} />
              {groups.map((group) => <Bar key={group} dataKey={group} stackId="orders" fill={GROUPS[group][1]} stroke="#10172e" strokeWidth={1} maxBarSize={28} isAnimationActive={false} />)}</BarChart></ResponsiveContainer></div>
          <div className="min-w-0 xl:col-span-2"><h3 className="text-sm font-medium">Paid and unpaid share</h3>
            <ul className="mb-2 mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-300">{shares.map(([key, name, color]) => { const value = groups.filter((group) => key === 'paid' ? group === 'Paid' : key === 'none' ? group === 'none' : group !== 'Paid' && group !== 'none').reduce((all, group) => all + amount(group), 0); return <li key={key} className="inline-flex items-center gap-1.5"><span aria-hidden className="h-0.5 w-3 rounded" style={{ background: color }} />{name} <strong className="tabular-nums">{share(value, whole)}</strong></li>; })}</ul>
            <ResponsiveContainer width="100%" height={260}><LineChart data={lines} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}><CartesianGrid stroke="#1e2a4a" vertical={false} /><XAxis dataKey="label" tick={tick} axisLine={false} tickLine={false} minTickGap={24} /><YAxis width={42} domain={[0, 100]} tick={tick} axisLine={false} tickLine={false} tickFormatter={(value: number) => `${value}%`} />
              <Tooltip cursor={{ stroke: '#64748b' }} content={({ active, payload }) => active && payload?.length ? <div className={tip}><p className="mb-1 text-slate-400">{payload[0].payload.label}</p>{shares.map(([key, name]) => <p key={key} className="flex gap-3 text-slate-300">{name}<strong className="ml-auto tabular-nums text-slate-100">{payload[0].payload[key] === null ? '—' : `${Math.round(payload[0].payload[key])}%`}</strong></p>)}</div> : null} />
              {shares.map(([key, , color]) => <Line key={key} dataKey={key} stroke={color} strokeWidth={2} dot={data.trend.length === 1} connectNulls isAnimationActive={false} />)}</LineChart></ResponsiveContainer>
            {data.hourly && <p className="text-xs text-slate-500">Running total through the day.</p>}</div></div>}
    </Panel>

    <Panel title="First visit against last visit" note="Every order counts once in each column. The first visit is how the buyer first reached the store; the last visit led to the order. Click a figure to see its sources and orders.">
      <div className="mb-4 space-y-2">{(['first', 'last'] as const).map((key) => <div key={key} className="flex items-center gap-3 text-xs"><span className="w-16 shrink-0 text-slate-400">{SIDES[key]}</span><div className="flex h-3 flex-1 gap-0.5 overflow-hidden rounded">{groups.map((group) => { const value = sum(key, (own) => own === group); return value > 0 && <div key={group} title={`${GROUPS[group][0]}: ${number.format(value)}, ${share(value, totals.orders)}`} style={{ flexGrow: value, flexBasis: 0, background: GROUPS[group][1] }} />; })}</div></div>)}</div>
      <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-sm"><thead className="border-b border-white/10 text-xs text-slate-400"><tr>{['Channel', 'First visit', 'Last visit'].map((name) => <th key={name} scope="col" className={`${th} text-left`}>{name}</th>)}</tr></thead>
        <tbody className="divide-y divide-white/5">{buckets.map((name) => { const [first, last] = [data.first, data.last].map((rows) => rows.find((row) => row.bucket === name)); return <tr key={name}><th scope="row" className="px-2 py-2 text-left font-normal text-slate-200"><Channel touch={(last ?? first)!} /></th>
          {([['first', first], ['last', last]] as const).map(([key, row]) => <td key={key} className="px-2 py-2">{row?.orders ? <><button type="button" onClick={() => open(name, key)} className="tabular-nums text-slate-100 underline decoration-sky-400/40 underline-offset-4 hover:text-sky-300">{number.format(row.orders)}</button> <span className="text-xs text-slate-400">{share(row.orders, totals.orders)}</span><span className="block text-xs text-slate-400">{cash.format(row.revenue)}, {number.format(row.newCustomers)} new</span></> : '—'}</td>)}</tr>; })}</tbody></table></div>
    </Panel>

    <Panel title="How buyers moved between channels" note="Orders by first visit (rows) and last visit (columns). “Not traced” in a row means nobody knows how those buyers first arrived.">
      <div className="overflow-x-auto"><table className="w-full min-w-[620px] text-sm"><thead className="border-b border-white/10 text-xs text-slate-400"><tr><th scope="col" className={`${th} text-left`}>First visit ↓ Last visit →</th>{groups.map((group) => <th key={group} scope="col" className={`${th} text-right`}>{GROUPS[group][0]}</th>)}</tr></thead>
        <tbody className="divide-y divide-white/5">{groups.map((from) => <tr key={from}><th scope="row" className="px-2 py-2 text-left font-normal text-slate-200"><span className="inline-flex items-center gap-1.5"><Dot group={from} />{GROUPS[from][0]}</span></th>{groups.map((to) => { const cell = data.matrix[from][to]; return <td key={to} className="px-2 text-right tabular-nums" title={cash.format(cell.revenue)} style={{ background: cell.orders ? `rgb(57 135 229 / ${(0.08 + 0.4 * cell.orders / totals.orders).toFixed(2)})` : undefined }}>{cell.orders ? number.format(cell.orders) : <span className="text-slate-600">0</span>}</td>; })}</tr>)}</tbody></table></div>
    </Panel>

    <div ref={details} className="scroll-mt-24 space-y-5">
      <div className="flex flex-wrap items-center gap-3 text-sm text-slate-300"><Switch label="Visit of the lists below" options={SIDES} value={side} onChange={setSide} />
        <label className="inline-flex items-center gap-2">Channel <select value={bucket ?? ''} onChange={(event) => setBucket(event.target.value || null)} className="rounded-lg border border-white/10 bg-[var(--panel-2)] px-2.5 py-1.5 text-sm"><option value="">All</option>{buckets.map((name) => <option key={name} value={name}>{bucketName(name)}</option>)}</select></label></div>
      <Panel title="By source" note="Source and medium as Shopify or the checkout recorded them. “Decided by” names the evidence that set the channel.">
        <Table key={`${side}:${bucket}`} label="sources" rows={inBucket} initial="orders" columns={[
          { key: 'source', label: 'Source', value: (row) => row.source || '(none)' }, { key: 'medium', label: 'Medium', value: (row) => row.medium }, { key: 'label', label: 'Platform', value: (row) => row.label }, { key: 'type', label: 'Shopify’s type', value: (row) => row.sourceType },
          { key: 'channel', label: 'Channel', value: (row) => bucketName(row.bucket), cell: (row) => <Channel touch={row} /> }, { key: 'basis', label: 'Decided by', value: (row) => BASIS[row.basis] ?? row.basis },
          { key: 'orders', label: 'Orders', value: (row) => row.orders, cell: (row) => number.format(row.orders), number: true }, { key: 'new', label: 'New customers', value: (row) => row.newCustomers, cell: (row) => number.format(row.newCustomers), number: true }, { key: 'revenue', label: 'Order value', value: (row) => row.revenue, cell: (row) => cash.format(row.revenue), number: true }]} />
      </Panel>
      <Panel title="Latest orders" note={`The newest ${number.format(data.recent.length)} orders of the period, for spot checks against Shopify. Hover a visit to see the rule that decided it.`}>
        <Table key={`${side}:${bucket}`} label="orders" rows={orders} initial="placed" columns={[
          { key: 'name', label: 'Order', value: (row) => row.name }, { key: 'placed', label: 'Placed (IST)', value: (row) => row.createdAt, cell: (row) => Number.isFinite(Date.parse(row.createdAt)) ? when.format(new Date(row.createdAt)) : '—' }, visit('first'), visit('last'),
          { key: 'nth', label: 'Customer’s order no.', value: (row) => row.order, cell: (row) => row.order ?? '—', number: true }, { key: 'days', label: 'Days to order', value: (row) => row.days, cell: (row) => row.days ?? '—', number: true }, { key: 'revenue', label: 'Order value', value: (row) => row.revenue, cell: (row) => cash.format(row.revenue), number: true }]} />
      </Panel>
    </div>
  </div>;
}
