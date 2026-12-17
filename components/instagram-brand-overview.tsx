import Link from 'next/link';
import { ExternalLink } from 'lucide-react';
import { adShare, changeText, percent, shareText } from '@/components/instagram-report';
import { Section, StatLink, ToneBar, fmt, link } from '@/components/insight-kit';
import type { AdsReport } from '@/lib/instagram-ads';
import type { InstagramOutside } from '@/lib/instagram-outside';
import { postEngagement, storyTotals, type InstagramReport } from '@/lib/instagram-report';

const colors = { ours: '#3987e5', others: '#d95926' };
const day = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
const heads = 'border-b border-white/10 text-xs text-slate-400';
/** A small share that is not zero never reads as 0%. */
const share = (value: number) => value > 0 && value < 1 ? 'under 1%' : shareText(value);
const whole = (value: number | null | undefined) => value == null ? '—' : fmt(Math.round(value));
export type OverviewLinks = { handle: (view?: string) => string; hashtags: (sentiment?: string) => string; tagged: string };

function Split({ label, ours, others }: { label: string; ours: number | null; others: number | null }) {
  const total = (ours ?? 0) + (others ?? 0);
  return <tr><th scope="row" className="py-2.5 pr-3 text-left font-normal">{label}</th><td className="px-3 text-right tabular-nums">{whole(ours)}</td><td className="px-3 text-right tabular-nums">{whole(others)}</td>
    <td className="w-2/5 pl-3">{ours !== null && others !== null && total > 0 && <span className="flex h-2.5 gap-0.5" role="img" aria-label={`${label}: ${Math.round(100 * ours / total)}% ours, ${100 - Math.round(100 * ours / total)}% others`}>
      {ours > 0 && <span className="min-w-1 rounded-l" style={{ flexGrow: ours, flexBasis: 0, background: colors.ours }} />}{others > 0 && <span className="min-w-1 rounded-r" style={{ flexGrow: others, flexBasis: 0, background: colors.others }} />}</span>}</td></tr>;
}

type TopPost = { id: string; url: string | null; title: string; detail: string; engagement: number | null };
function TopPosts({ title, posts, empty }: { title: string; posts: TopPost[]; empty: string }) {
  return <Section title={title} note="By likes and comments.">{posts.length ? <ol className="divide-y divide-white/5 text-sm">{posts.map((post) => <li key={post.id} className="flex items-start gap-4 py-2">
    <span className="min-w-0 flex-1"><span className="line-clamp-2">{post.url ? <a href={post.url} target="_blank" rel="noreferrer" className={link}>{post.title}<ExternalLink className="ml-1 inline size-3 text-slate-500" /></a> : post.title}</span>
      <span className="block text-xs text-slate-400">{post.detail}</span></span><span className="tabular-nums">{fmt(post.engagement)}</span></li>)}</ol> : <p className="text-sm text-slate-400">{empty}</p>}</Section>;
}

export function InstagramBrandOverview({ handle, report, ads, outside, taggedRead, market, scope, links }: {
  handle: string | null; report: InstagramReport | null; ads: AdsReport | null; outside: InstagramOutside; taggedRead: boolean; market: string | null; scope: { from: string }; links: OverviewLinks;
}) {
  const { summary } = outside;
  const reach = report?.summary('reach');
  const views = report?.summary('views');
  const split = report && adShare(report);
  const stories = report && storyTotals(report.stories);
  const money = ads && new Intl.NumberFormat('en-IN', { style: 'currency', currency: ads.currency, maximumFractionDigits: 0 });
  const unread = ads?.days.filter(({ read }) => !read).length ?? 0;
  const newest = report?.snapshot?.posts.map(({ date }) => date).filter((date) => date !== null).sort().at(-1);
  // Meta counts every paid view of the handle, but spend is known only for the connected ad accounts.
  const unpaid = ads && !unread && ads.totals.spend === 0 && (split?.ads ?? 0) > 1000;
  const since = outside.hashtagPosts.since;
  const late = since && since.toISOString() > scope.from && since;
  const oldest = report?.snapshot?.posts.map(({ date }) => date).filter((date) => date !== null).sort()[0];
  // Agilitas Brand Intelligence keeps the handle's newest 50 posts, so a long period can start before the oldest of them.
  const cut = (report?.snapshot?.posts.length ?? 0) >= 50 && oldest !== undefined && oldest > scope.from;
  const ourTop: TopPost[] = report ? [...report.posts].sort((a, b) => (postEngagement(b) ?? -1) - (postEngagement(a) ?? -1)).slice(0, 5)
    .map((post) => ({ id: post.id, url: post.url, title: post.title, detail: [post.date && day.format(new Date(post.date)), post.reach !== null && `reached ${fmt(post.reach)}`].filter(Boolean).join(' · '), engagement: postEngagement(post) })) : [];
  const otherTop: TopPost[] = [...outside.posts].sort((a, b) => (b.engagement ?? -1) - (a.engagement ?? -1)).slice(0, 5)
    .map((post) => ({ id: post.id, url: post.url, title: post.title, detail: `${post.author ? `@${post.author}` : 'Author not shared by Meta'} · ${day.format(post.publishedAt)}`, engagement: post.engagement }));
  const creators = [...summary.people].sort((a, b) => (b.engagement ?? -1) - (a.engagement ?? -1)).slice(0, 8);
  const place = market ? ` in ${market}` : '';

  return <>
    <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
      <StatLink label="Followers" value={fmt(report?.snapshot?.followers)} href={report ? links.handle('audience') : undefined} note={report?.growth ? `${report.growth.delta >= 0 ? '+' : ''}${fmt(report.growth.delta)} since ${day.format(new Date(report.growth.from))}` : undefined} />
      {report?.window ? <StatLink label="People reached" value={fmt(report.window.reach)} note="Each person once" />
        : <StatLink label="People reached a day" value={whole(reach?.average)} note={report ? 'Daily average. Choose 7 or 30 days for the total' : undefined} />}
      <StatLink label="Posts by us" value={report ? fmt(report.totals.posts) : '—'} color={colors.ours} href={report?.totals.posts ? links.handle('posts') : undefined} note={stories?.stories ? `And ${fmt(stories.stories)} ${stories.stories === 1 ? 'story' : 'stories'} saved` : undefined} />
      <StatLink label="Posts by others" value={fmt(summary.posts)} color={colors.others} note="Each post counted once" />
      <StatLink label="Ad spend on Instagram" value={ads && money ? money.format(ads.totals.spend) : '—'} href={ads ? links.handle('ads') : undefined} note={!ads ? 'No ad account connected' : unread ? `${fmt(unread)} ${unread === 1 ? 'day is' : 'days are'} not read yet` : unpaid ? 'In the connected ad accounts' : undefined} />
    </div>

    <Section className="mb-5" title={handle ? `Our handle: @${handle}` : 'Our handle'} note="Only Meta’s figures for our own account include reach and views." action={report && <Link href={links.handle()} className={link}>Full report</Link>}>
      {report ? <dl className="grid grid-cols-2 gap-4 text-sm lg:grid-cols-4">
        {([['Views', fmt(views?.total), views?.change == null || views.change > 1000 ? null : `${changeText(views.change)} vs the period before`],
          ['Organic views', fmt(split?.organic), split ? `${share(100 - split.share)} of views` : null], ['Views from ads', fmt(split?.ads), split ? `${share(split.share)} of views` : null],
          ['Engagement rate', percent(report.totals.rate), 'Likes and comments ÷ reach of the posts']] as const).map(([label, value, note]) =>
          <div key={label}><dt className="text-xs text-slate-400">{label}</dt><dd className="mt-0.5 text-lg font-semibold tabular-nums">{value}{note && <span className="block text-xs font-normal text-slate-400">{note}</span>}</dd></div>)}
      </dl> : null}
      {unpaid && <p className="mt-3 text-xs text-amber-300">Meta counts {fmt(split!.ads)} views from ads, but the connected ad accounts spent nothing. Another ad account has probably paid for them, and Agilitas Brand Intelligence cannot read its spend.</p>}
      {!report && <p className="text-sm text-slate-400">No Instagram handle is connected for this brand, so only posts by others are shown.</p>}
    </Section>

    <Section className="mb-5" title="Us compared with others" note="Likes and comments are the only figures Meta gives for both. Ads can raise the numbers of our posts.">
      <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-sm"><thead className={heads}><tr><th scope="col" className="py-2 pr-3 text-left font-medium">Posts published in the period</th>
        {([['Ours', colors.ours], ['Others', colors.others]] as const).map(([name, color]) => <th key={name} scope="col" className="px-3 text-right font-medium"><span className="mr-1.5 inline-block size-2 rounded-full" style={{ background: color }} />{name}</th>)}<th scope="col" className="pl-3 text-left font-medium">Share</th></tr></thead>
        <tbody className="divide-y divide-white/5">
          <Split label="Posts" ours={report?.totals.posts ?? null} others={summary.posts} /><Split label="Likes" ours={report?.totals.likes ?? null} others={summary.likes} />
          <Split label="Comments" ours={report?.totals.comments ?? null} others={summary.comments} />
          <tr><th scope="row" className="py-2.5 pr-3 text-left font-normal">Likes and comments per post</th><td className="px-3 text-right tabular-nums">{whole(report?.totals.perPost)}</td><td className="px-3 text-right tabular-nums">{whole(summary.perPost)}</td><td /></tr>
        </tbody></table></div>
      {late && <p className="mt-2 text-xs text-slate-400">Agilitas Brand Intelligence has saved hashtag posts only since {day.format(late)}, so the side of others is incomplete before that day.</p>}
      {cut && <p className="mt-2 text-xs text-slate-400">Agilitas Brand Intelligence keeps our 50 newest posts, the oldest from {day.format(new Date(oldest!))}, so our side is incomplete for this period.</p>}
    </Section>

    <div className="mb-5 grid gap-5 lg:grid-cols-2">
      <Section title="What other people post" note={`${fmt(summary.tagged)} tag our handle, ${fmt(summary.hashtag)} use our hashtags${place}, and ${fmt(summary.both)} do both.`}>
        <ToneBar tally={summary.tone} label="Posts by others" legend href={(sentiment) => links.hashtags(sentiment)} />
        <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">{taggedRead && <Link href={links.tagged} className={link}>Posts that tag us</Link>}<Link href={links.hashtags()} className={link}>Posts with our hashtags</Link></p>
        <p className="mt-2 text-xs text-slate-400">The colours open the hashtag posts of that tone. {market && outside.hashtagPosts.everywhere > outside.hashtagPosts.local && `Only ${fmt(outside.hashtagPosts.local)} of ${fmt(outside.hashtagPosts.everywhere)} hashtag posts could be placed${place}. `}
          Hashtag posts are the ones Agilitas Brand Intelligence has collected, not Instagram’s full total.{!taggedRead && ' Posts that tag the handle are not included here.'}</p>
      </Section>
      <Section title="People behind the biggest posts" note="Among those who tag our handle. Meta does not share who wrote a hashtag post.">
        {creators.length ? <table className="w-full text-sm"><thead className={heads}><tr><th scope="col" className="py-1.5 text-left font-medium">Person</th>{['Followers', 'Posts', 'Likes and comments'].map((name) => <th key={name} scope="col" className="pl-3 text-right font-medium">{name}</th>)}</tr></thead>
          <tbody className="divide-y divide-white/5">{creators.map((person) => <tr key={person.name}><th scope="row" className="py-1.5 text-left font-normal">@{person.name}</th><td className="pl-3 text-right tabular-nums">{fmt(person.followers)}</td><td className="pl-3 text-right tabular-nums">{fmt(person.posts)}</td><td className="pl-3 text-right tabular-nums">{fmt(person.engagement)}</td></tr>)}</tbody></table>
          : <p className="text-sm text-slate-400">Nobody is known to have tagged the handle in this period.</p>}
      </Section>
    </div>
    <div className="grid gap-5 lg:grid-cols-2">
      <TopPosts title="Our top posts" posts={ourTop} empty={!report ? 'No Instagram handle is connected for this brand.' : newest ? `Nothing was published in this period. The newest post is from ${day.format(new Date(newest))}.` : 'Nothing was published in this period.'} />
      <TopPosts title="Top posts by others" posts={otherTop} empty="No posts by others were found in this period." />
    </div>
  </>;
}
