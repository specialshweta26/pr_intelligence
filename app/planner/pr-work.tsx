import Link from 'next/link';
import { dayName, stamp } from '@/app/youtube/parts';
import { fmt, link, Section } from '@/components/insight-kit';
import { webUrl, type getCampaignActivity } from '@/lib/media-relations';

export type Activity = Awaited<ReturnType<typeof getCampaignActivity>>;
export const pitchesHref = (projectId: number, prId: number) => `/media/campaigns?rs=1&brand=${projectId}&campaign=${prId}`;

/** What the team logged on Pitches & placements for this campaign. */
export function PrWork({ activity: { pitches, placements }, href }: { activity: Activity; href: string }) {
  const count = (...statuses: string[]) => pitches.filter(({ status }) => statuses.includes(status)).length;
  return <Section title="Pitches and placements" note="Who you contacted, and the articles you confirmed as this campaign’s." action={<Link href={href} className={`text-sm ${link}`}>Open</Link>}>
    {!pitches.length && !placements.length ? <p className="text-sm text-slate-400">Nothing logged yet. Add a “Pitch to a journalist” under Content, approve it, and log who you sent it to. When an article appears, <Link href={href} className={link}>confirm it here</Link>.</p> : <>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">{[['Pitches sent', count('sent', 'replied', 'declined')], ['Replied', count('replied')], ['Declined', count('declined')], ['Confirmed placements', placements.length]].map(([label, value]) =>
        <div key={label} className="rounded-lg bg-white/5 px-3 py-2"><dt className="text-xs text-slate-400">{label}</dt><dd className="text-xl font-semibold tabular-nums">{fmt(Number(value))}</dd></div>)}</dl>
      {placements.length > 0 && <ul className="mt-4 space-y-2 text-sm">{placements.slice(0, 5).map((item) => { const url = webUrl(item.url); const pitch = pitches.find(({ id }) => id === item.pitchId); return <li key={item.id}>{url ? <a href={url} target="_blank" rel="noreferrer" className={link}>{item.title}</a> : item.title}
        <span className="block text-xs text-slate-400">{item.outlet} · {stamp.format(item.publishedAt)}{pitch && ` · from the pitch to ${pitch.recipient}`}</span></li>; })}</ul>}
      {pitches.length > 0 && <ul className="mt-4 space-y-1 text-sm text-slate-300">{pitches.slice(0, 5).map((pitch) => <li key={pitch.id}>{pitch.recipient}: {pitch.subject} <span className="text-xs text-slate-400">{dayName(pitch.activityDate)}, {pitch.status}</span></li>)}</ul>}
      {(placements.length > 5 || pitches.length > 5) && <p className="mt-2 text-xs text-slate-500">The newest five of each. <Link href={href} className={link}>See all</Link></p>}</>}
  </Section>;
}
