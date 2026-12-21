import Link from 'next/link';
import { ArrowUpRight, ExternalLink } from 'lucide-react';
import type { IntelligenceEvidenceRow } from '@/lib/intelligence-query';
import { netSentiment, type BrandSnapshot, type Tally } from '@/lib/portfolio';
import { cleanHeadline, externalUrl } from '@/lib/headline';
import { sourceLabel } from '@/lib/source-label';
import { themeLabel } from '@/lib/themes';
import { socialPlatforms } from '@/lib/social-account-platforms';

export const sideColors = { article: '#3987e5', post: '#d95926', video: '#e3c34a', audience: '#199e70' } as const;
export const sideLabels = { article: 'News (PR)', post: 'Social', video: 'YouTube', audience: 'Community' } as const;
export const sideKeys = ['article', 'post', 'video', 'audience'] as const;
const number = new Intl.NumberFormat('en-IN');
const when = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
export const fmt = (value: number | null | undefined) => value == null ? '—' : number.format(value);
export const signed = (value: number | null) => value === null ? '—' : `${value > 0 ? '+' : ''}${Math.round(value)}`;
export const link = 'text-sky-300 hover:underline';

/** A figure that opens what it counts. Zero has nothing to open, so it stays plain. */
export function Count({ value, href, label, className = '' }: { value: number | null; href: string; label: string; className?: string }) {
  return value ? <Link href={href} aria-label={`${fmt(value)} ${label}. Open the sources`} title={`Open ${label}`}
    className={`tabular-nums text-slate-100 underline decoration-sky-400/40 decoration-1 underline-offset-4 hover:text-sky-300 hover:decoration-sky-300 ${className}`}>{fmt(value)}</Link>
    : <span className={`tabular-nums text-slate-400 ${className}`}>{fmt(value)}</span>;
}

export function Delta({ current, previous, baseline, why = 'Agilitas Brand Intelligence started collecting after the previous period began, so a comparison would mislead.' }: { current: number; previous: number; baseline: boolean; why?: string }) {
  if (!baseline) return <span className="text-xs text-slate-400" title={why}>No baseline yet</span>;
  if (!previous) return <span className="text-xs text-slate-400">None in previous period</span>;
  const change = Math.round((current / previous - 1) * 100);
  return <span className="text-xs text-slate-300">{change > 0 ? '▲' : change < 0 ? '▼' : '•'} {Math.abs(change)}% <span className="text-slate-400">vs {fmt(previous)} before</span></span>;
}

const tones = [
  ['positive', 'Positive', '#34d399'], ['neutral', 'Neutral', '#94a3b8'], ['mixed', 'Mixed', '#fbbf24'], ['negative', 'Negative', '#f87171'], ['unclassified', 'Not classified', '#334155'],
] as const;

/** Shown where a YouTube figure would need YouTube's approval, so nobody reads the gap as zero. */
export function YoutubeLocked({ what = 'Sentiment and themes' }: { what?: string }) {
  return <p className="text-xs text-slate-400">{what} of YouTube videos: off. <Link href="/youtube/setup" className={link}>Needs YouTube’s approval</Link></p>;
}

/** Sentiment split. Each segment opens the items with that sentiment. */
export function ToneBar({ tally, href, label, legend }: {
  tally: Pick<Tally, 'positive' | 'neutral' | 'mixed' | 'negative' | 'unclassified'>; href: (sentiment: string) => string; label: string; legend?: boolean;
}) {
  const parts = tones.filter(([key]) => tally[key] > 0);
  if (!parts.length) return <span className="text-xs text-slate-400">—</span>;
  return <div>
    <div className="flex h-2.5 gap-0.5">
      {parts.map(([key, name, color], index) => <Link key={key} href={href(key)} title={`${name}: ${fmt(tally[key])}`} aria-label={`${label}: ${fmt(tally[key])} ${name.toLowerCase()}. Open the sources`}
        className={`min-w-1.5 transition hover:brightness-125 ${index === 0 ? 'rounded-l' : ''} ${index === parts.length - 1 ? 'rounded-r' : ''}`}
        style={{ flexGrow: tally[key], flexBasis: 0, background: color }} />)}
    </div>
    {legend && <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
      {parts.map(([key, name, color]) => <Link key={key} href={href(key)} className="inline-flex items-center gap-1.5 text-slate-300 hover:text-sky-300">
        <span className="size-2 rounded-full" style={{ background: color }} />{name} <span className="tabular-nums">{fmt(tally[key])}</span></Link>)}
    </div>}
  </div>;
}

export function StatLink({ label, value, href, note, color }: { label: string; value: string; href?: string; note?: React.ReactNode; color?: string }) {
  const body = <>
    <span className="flex items-center gap-2 text-xs font-medium text-slate-400">
      {color && <span className="size-2 rounded-full" style={{ background: color }} />}{label}
      {href && <ArrowUpRight className="ml-auto size-3.5 text-slate-500 group-hover:text-sky-300" />}
    </span>
    <span className="mt-1 block text-2xl font-semibold tabular-nums text-slate-100">{value}</span>
    {note && <span className="mt-0.5 block text-xs text-slate-400">{note}</span>}
  </>;
  return href ? <Link href={href} className="panel group block p-4 transition hover:border-sky-400/50">{body}</Link> : <div className="panel p-4">{body}</div>;
}

export function Section({ title, note, action, children, className = '' }: {
  title: string; note?: string; action?: React.ReactNode; children: React.ReactNode; className?: string;
}) {
  return <section className={`panel min-w-0 p-4 ${className}`}>
    <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <div><h2 className="font-semibold">{title}</h2>{note && <p className="mt-0.5 text-xs text-slate-400">{note}</p>}</div>
      {action && <div className="text-sm">{action}</div>}
    </div>
    {children}
  </section>;
}

/** Newest items, each opening its original article or post. */
export function EvidenceList({ rows, brand, empty }: { rows: (IntelligenceEvidenceRow & { brand?: string })[]; brand?: boolean; empty: string }) {
  if (!rows.length) return <p className="text-sm text-slate-400">{empty}</p>;
  return <ul className="divide-y divide-white/5">{rows.map((row) => {
    const url = externalUrl(row.url);
    const publisher = row.kind === 'article' ? row.channel === 'newsdata' ? row.author : row.community : row.author;
    const headline = cleanHeadline(row.title || row.preview, publisher) || 'Untitled item';
    const color = tones.find(([key]) => key === row.sentiment)?.[2] ?? '#334155';
    return <li key={`${row.brand}:${row.kind}:${row.item_id}`} className="flex gap-2.5 py-2">
      <span className="mt-1.5 size-2 shrink-0 rounded-full" style={{ background: color }} title={row.sentiment === 'withheld' ? 'Sentiment needs YouTube’s approval' : `Sentiment: ${row.sentiment}`} />
      <div className="min-w-0">
        {url ? <a href={url} target="_blank" rel="noreferrer" className="line-clamp-2 text-sm text-slate-200 hover:text-sky-300">{headline}<ExternalLink className="ml-1 inline size-3 text-slate-500" /></a>
          : <span className="line-clamp-2 text-sm">{headline}</span>}
        <p className="mt-0.5 truncate text-xs text-slate-400">{[brand && row.brand, publisher, sourceLabel(row.platform), when.format(new Date(row.published_at))].filter(Boolean).join(' · ')}{row.sentiment !== 'withheld' && <span className="sr-only"> · {row.sentiment}</span>}</p>
      </div>
    </li>;
  })}</ul>;
}

type Handle = BrandSnapshot['handles'][number] & { brand?: string };
export function HandleTable({ handles, detail, tone }: {
  handles: Handle[]; detail: (handle: Handle) => string; tone: (handle: Handle, sentiment?: string) => string;
}) {
  const brands = handles.some(({ brand }) => brand);
  return <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm">
    <thead className="border-b border-white/10 text-xs text-slate-400"><tr>
      <th scope="col" className="py-2 pr-3 font-medium">Handle</th>{brands && <th scope="col" className="px-3 font-medium">Brand</th>}
      <th scope="col" className="px-3 text-right font-medium">Followers</th><th scope="col" className="px-3 text-right font-medium">Posts</th>
      <th scope="col" className="px-3 text-right font-medium">Interactions</th><th scope="col" className="w-48 px-3 font-medium">Audience tone</th>
      <th scope="col" className="pl-3 font-medium">Status</th>
    </tr></thead>
    <tbody className="divide-y divide-white/5">{handles.map((handle) => {
      const { totals } = handle;
      const interactions = totals.measured ? (totals.likes ?? 0) + (totals.comments ?? 0) + (totals.shares ?? 0) : null;
      return <tr key={`${handle.brand}:${handle.key}`}>
        <th scope="row" className="py-2 pr-3 font-medium">
          <Link href={detail(handle)} className={link}>{handle.label}</Link>
          {handle.url && <a href={handle.url} target="_blank" rel="noreferrer" aria-label={`Open ${handle.label} on ${socialPlatforms[handle.platform]}`} className="ml-1.5 text-slate-500 hover:text-sky-300"><ExternalLink className="inline size-3" /></a>}
          <span className="block text-xs font-normal text-slate-400">{socialPlatforms[handle.platform]}</span>
        </th>
        {brands && <td className="px-3 text-slate-300">{handle.brand}</td>}
        <td className="px-3 text-right tabular-nums">{fmt(handle.followers)}{handle.growth && <span className="block text-xs text-slate-400" title={`${handle.growth.from} to ${handle.growth.to}`}>{handle.growth.delta > 0 ? '+' : ''}{fmt(handle.growth.delta)} since {when.format(new Date(handle.growth.from))}</span>}</td>
        <td className="px-3 text-right"><Count value={totals.posts} href={detail(handle)} label={`${totals.posts === 1 ? 'post' : 'posts'} from ${handle.label}`} /></td>
        <td className="px-3 text-right"><Count value={interactions} href={detail(handle)} label={`interactions on ${handle.label}`} /></td>
        <td className="px-3">{handle.tone ? <ToneBar tally={handle.tone} label={handle.label} href={(sentiment) => tone(handle, sentiment)} /> : <span className="text-xs text-slate-400">—</span>}</td>
        <td className="max-w-48 pl-3 text-xs text-slate-400">{handle.issue ? <span className="text-amber-300">{handle.issue}</span>
          : handle.refreshedAt ? `Synced ${when.format(new Date(handle.refreshedAt))}` : handle.credentialSet ? 'Ready to refresh' : 'Token needed'}</td>
      </tr>;
    })}</tbody>
  </table></div>;
}

const highlightColors = { good: '#34d399', bad: '#f87171', info: '#38bdf8', setup: '#fbbf24' };
export function Highlights({ items }: { items: import('@/lib/portfolio').Highlight[] }) {
  if (!items.length) return null;
  return <section aria-label="What stands out" className="mb-5 grid gap-2 md:grid-cols-2">
    {items.map(({ tone, text, href, action }) => <Link key={text} href={href} className="panel group flex items-start gap-2.5 px-3 py-2.5 text-sm text-slate-200 hover:border-sky-400/50">
      <span className="mt-1.5 size-2 shrink-0 rounded-full" style={{ background: highlightColors[tone] }} />
      <span className="min-w-0 flex-1">{text}</span><span className="shrink-0 text-xs text-sky-300 group-hover:underline">{action} →</span>
    </Link>)}
  </section>;
}

export function NetSentiment({ tally }: { tally: Tally }) {
  const value = netSentiment(tally);
  const classified = tally.positive + tally.neutral + tally.mixed + tally.negative;
  return <span title="100 × (positive − negative) ÷ classified items">{signed(value)} <span className="text-xs font-normal text-slate-400">net, {fmt(classified)} classified</span></span>;
}

type Theme = BrandSnapshot['themes'][number];
export function ThemeTable({ themes, evidence, rowExtra }: {
  themes: Theme[]; evidence: (filters: Record<string, string | undefined>) => string;
  /** Detail shown under a theme, such as its topics and sources. */
  rowExtra?: (theme: Theme) => React.ReactNode;
}) {
  // Videos have no themes until YouTube approves it, and an empty column would read as zero.
  const kinds = sideKeys.filter((kind) => kind !== 'video' || themes.some(({ video }) => video.items));
  return <div className="overflow-x-auto"><table className="w-full min-w-[600px] text-sm">
    <thead className="border-b border-white/10 text-xs text-slate-400"><tr>
      <th scope="col" className="py-2 pr-3 text-left font-medium">Theme</th><th scope="col" className="px-3 text-right font-medium">Items</th>
      {kinds.map((kind) => <th key={kind} scope="col" className="px-3 text-right font-medium">{sideLabels[kind]}</th>)}
      <th scope="col" className="w-56 px-3 text-left font-medium">Sentiment</th><th scope="col" className="pl-3 text-right font-medium">Net</th>
    </tr></thead>
    <tbody className="divide-y divide-white/5">{themes.map((theme) => {
      const name = themeLabel(theme.label);
      return <tr key={theme.label} className="align-top">
        <th scope="row" className="py-2 pr-3 text-left font-medium"><Link href={evidence({ theme: theme.label })} className={link}>{name}</Link>{rowExtra?.(theme)}</th>
        <td className="px-3 py-2 text-right"><Count value={theme.items} href={evidence({ theme: theme.label })} label={`${name} items`} /></td>
        {kinds.map((kind) => <td key={kind} className="px-3 py-2 text-right"><Count value={theme[kind].items} href={evidence({ theme: theme.label, kind })} label={`${name} ${sideLabels[kind]} items`} /></td>)}
        <td className="px-3 py-3"><ToneBar tally={theme} label={name} href={(sentiment) => evidence({ theme: theme.label, sentiment })} /></td>
        <td className="py-2 pl-3 text-right tabular-nums">{signed(netSentiment(theme))}</td>
      </tr>;
    })}</tbody>
  </table></div>;
}
