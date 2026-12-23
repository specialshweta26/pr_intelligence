import Link from 'next/link';
import { Suspense } from 'react';
import { dayName } from '@/app/youtube/parts';
import { fmt, link, Section, signed } from '@/components/insight-kit';
import { EmptyState, PageHeader } from '@/components/ui';
import { getAgilitasScope } from '@/lib/agilitas-scope-server';
import { getCurrentUser } from '@/lib/auth';
import { brandName } from '@/lib/brand-name';
import { fixedScope } from '@/lib/campaign-planner';
import { APART, compareSides, ENOUGH, SIDES, type Side } from '@/lib/campaign-research';
import { getCurrentProject } from '@/lib/data';
import { brandContext } from '@/lib/intelligence-context';
import { getBrandPulse } from '@/lib/intelligence-query';
import { intelligenceHref, intelligenceScope, type IntelligenceScope } from '@/lib/intelligence-scope';
import { rank } from '@/lib/portfolio';
import { themeLabel } from '@/lib/themes';
import { editorOf } from '@/lib/youtube/access';
import { PlannerTabs } from '../parts';

export const metadata = { title: 'Campaign research' };
export const dynamic = 'force-dynamic';

const NAMES: Record<Side, string> = { article: 'News', post: 'Social posts', audience: 'Comments and tags' };

export default async function ResearchPage() {
  const [project, given] = await Promise.all([getCurrentProject(), getAgilitasScope()]);
  if (!project) return <EmptyState message="Select a brand to research." />;
  const chosen = given ?? intelligenceScope({});
  const scope = fixedScope({ brand: project.id, market: chosen.market }, chosen.start, chosen.end);
  const name = brandName(project.name);
  return <div className="space-y-5">
    <PageHeader title="Campaign research" subtitle={`Where the news, social posts and ${name}’s own community agree, and where they do not. Every figure opens its sources.`} />
    <PlannerTabs here="/planner/research" projectId={project.id} />
    <Suspense key={`${project.id}:${scope.start}:${scope.end}:${scope.market}`} fallback={<div role="status" className="panel px-6 py-14 text-center text-sm text-slate-300">Comparing what each side says about {name}…</div>}><Compare project={project} scope={scope} name={name} /></Suspense>
    <Section title="More research"><ul className="grid gap-2 text-sm sm:grid-cols-2">
      {[[`/benchmark?rs=1&brand=${project.id}`, 'Compare with competitors', 'Who is talked about more, and how'], [`/search/queries?rs=1&brand=${project.id}`, 'What people search', 'Queries, rankings and rising searches'], [`/ask?rs=1&brand=${project.id}`, 'Ask the data', 'A question in your own words'], [`/insights/instagram/audience?rs=1&brand=${project.id}`, 'Community conversations', 'What people ask, praise and complain about']].map(([href, label, text]) =>
        <li key={href}><Link href={href} className={link}>{label}</Link> <span className="text-slate-400">{text}</span></li>)}</ul></Section>
  </div>;
}

async function Compare({ project, scope, name }: { project: NonNullable<Awaited<ReturnType<typeof getCurrentProject>>>; scope: IntelligenceScope; name: string }) {
  const user = await getCurrentUser();
  if (!user) return null;
  // Comments on the brand's own handles are for its owner and admins.
  const shown: readonly Side[] = await editorOf(project.id) ? SIDES : SIDES.filter((side) => side !== 'audience');
  const context = await brandContext(project, scope, user);
  const rows = compareSides(rank((await getBrandPulse(context)).filter(({ section }) => section === 'theme')), shown);
  const evidence = (theme: string, kind: Side, sentiment?: string) => intelligenceHref('/intelligence/evidence', context.scope, { theme, kind, sentiment });
  if (!rows.length) return <EmptyState message={`Too little was said about ${name} in these dates to compare. Try a longer period.`} />;
  const apart = rows.filter(({ gap }) => gap !== null && gap >= APART);
  const silent = rows.filter((row) => row.silent.length);
  return <>
    <Section title="Where they disagree" note={`${dayName(scope.start)} to ${dayName(scope.end)}. At least ${APART} points apart in net sentiment, which runs from −100 to +100.`}>
      {apart.length ? <ul className="space-y-2 text-sm text-slate-300">{apart.map(({ theme, best, worst, sides }) => <li key={theme}><span className="font-medium text-slate-100">{themeLabel(theme)}:</span> <Link href={evidence(theme, best!)} className={link}>{NAMES[best!].toLowerCase()}</Link> {best === 'article' ? 'is' : 'are'} at {signed(sides[best!].net)}, but <Link href={evidence(theme, worst!)} className={link}>{NAMES[worst!].toLowerCase()}</Link> {worst === 'article' ? 'is' : 'are'} at {signed(sides[worst!].net)}. {sides[worst!].net! < 0 && <Link href={evidence(theme, worst!, 'negative')} className={link}>Read the criticism</Link>}</li>)}</ul>
        : <p className="text-sm text-slate-400">No subject with enough rated items on two sides is that far apart.</p>}
      {silent.length > 0 && <ul className="mt-3 space-y-1 border-t border-white/10 pt-3 text-sm text-slate-400">{silent.map((row) => <li key={row.theme}>{themeLabel(row.theme)}: nothing in {row.silent.map((side) => NAMES[side].toLowerCase()).join(' or ')}, although others talk about it.</li>)}</ul>}
    </Section>
    <Section title="Every subject, side by side" note={`Items, then net sentiment. A dash means fewer than ${ENOUGH} rated items. YouTube is left out until YouTube approves ratings of its videos.`}>
      <div className="overflow-x-auto"><table className="w-full min-w-[480px] text-sm"><thead className="border-b border-white/10 text-xs text-slate-400"><tr><th scope="col" className="w-2/5 py-2 text-left font-medium">Subject</th>{shown.map((side) => <th key={side} scope="col" className="px-2 text-right font-medium">{NAMES[side]}</th>)}<th scope="col" className="px-2 text-right font-medium">Apart</th></tr></thead>
        <tbody className="divide-y divide-white/5">{rows.map(({ theme, sides, gap }) => <tr key={theme}><th scope="row" className="py-1.5 text-left font-normal text-slate-300">{themeLabel(theme)}</th>
          {shown.map((side) => <td key={side} className="whitespace-nowrap px-2 text-right tabular-nums">{sides[side].items ? <Link href={evidence(theme, side)} className={link}>{fmt(sides[side].items)}</Link> : <span className="text-slate-500">0</span>} <span className="inline-block w-10 text-slate-400">{signed(sides[side].net)}</span></td>)}
          <td className="px-2 text-right tabular-nums">{gap ?? '—'}</td></tr>)}</tbody></table></div>
    </Section></>;
}
