import Link from 'next/link';
import { Suspense } from 'react';
import { dayName, stamp } from '@/app/youtube/parts';
import { Count, Delta, fmt, link, Section, signed, StatLink } from '@/components/insight-kit';
import { EmptyState, PageHeader } from '@/components/ui';
import { getCurrentUser, isAdmin, type User } from '@/lib/auth';
import { brandName } from '@/lib/brand-name';
import { intelligenceHref, intelligenceScope } from '@/lib/intelligence-scope';
import { netSentiment, portfolioProjects } from '@/lib/portfolio';
import { isDemoMode } from '@/lib/session';
import { actionsOf, CHANNELS, changeOf, channelsOf, overclaim, weekOf, type Action, type Kind, type Week } from '@/lib/week';
import { factsFor, salesOf, weekFacts, type Sales, type WeekFacts } from '@/lib/week-data';

export const metadata = { title: 'Marketing week' };
export const dynamic = 'force-dynamic';

type Project = WeekFacts['project'];
const money = (value: number, currency = 'INR') => new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 0 }).format(value);
const span = (start: string, end: string) => `${dayName(start)} to ${dayName(end)}`;
const step = 'rounded-lg border border-white/10 px-3 py-1.5 text-sm text-slate-200 hover:bg-white/5';

export default async function WeekPage({ searchParams }: { searchParams: Promise<{ to?: string | string[] }> }) {
  const [{ to }, user, { shown }] = await Promise.all([searchParams, getCurrentUser(), portfolioProjects()]);
  if (!user || !shown.length) return <EmptyState message="No brands yet. Create a listening project for each brand." />;
  const today = intelligenceScope({ period: 'today' }).end;
  const week = weekOf(today, typeof to === 'string' ? to : undefined);
  return <>
    <PageHeader title="Marketing week" subtitle={`${span(week.start, week.end)}, compared with ${span(week.previousStart, week.previousEnd)}. Every brand on one page: what happened, and what to do next.`} />
    <div className="mb-5 flex flex-wrap items-center gap-2">
      <Link href={`/week?to=${week.earlier}`} className={step}>Week before</Link>
      {week.later && <Link href={`/week?to=${week.later}`} className={step}>Week after</Link>}
      {!week.latest && <Link href="/week" className={step}>Latest week</Link>}
      <nav aria-label="Brands on this page" className="flex flex-wrap gap-x-4 gap-y-1 text-sm sm:ml-auto">{shown.map(({ id, name }) => <a key={id} href={`#brand-${id}`} className={link}>{brandName(name)}</a>)}</nav>
    </div>
    <details className="mb-5 text-xs text-slate-400"><summary className="cursor-pointer text-slate-300">How to read this page</summary><div className="mt-2 max-w-4xl space-y-1">
      <p>The week is the last seven full days. Today is left out, because half a day looks like a fall. Google finishes its counts two or three days late, so searches show the last seven days Google has finished.</p>
      <p>Actions come from fixed rules, not from AI, and each says which figures set it off. Problems come before chances, with three at most.</p>
      <p>Mentions follow each brand’s own country setting, as on its overview.</p>
      <p>A dash means the figure is not known. It never means zero. Most figures open the page they come from.</p></div></details>
    <div className="space-y-8">{shown.map((project) => <Suspense key={`${project.id}:${week.end}`} fallback={<Waiting text={`Reading ${brandName(project.name)}’s week.`} />}>
      <Brand project={project} user={user} week={week} today={today} /></Suspense>)}</div>
  </>;
}

const Waiting = ({ text }: { text: string }) => <div role="status" className="panel px-5 py-8 text-center text-sm text-slate-300">{text}</div>;

async function Brand({ project, user, week, today }: { project: Project; user: User; week: Week; today: string }) {
  // Orders come from another system and take longer, so the rest of the brand is shown while they are read.
  // Money is for the brand's owner and admins, as on the pages it comes from.
  const mayRead = !isDemoMode() && (isAdmin(user) || project.ownerId === user.id);
  const sales = salesOf(project.id, week, today, mayRead);
  // It is awaited further down. An error meanwhile must not count as unhandled.
  sales.catch(() => undefined);
  const facts = await weekFacts(project, user, week, today, new Date(), mayRead);
  const { ads, search, all, rated, rateable, by, voices, styles } = facts;
  const name = brandName(project.name);
  const evidence = (more: Record<string, string | undefined> = {}) => intelligenceHref('/intelligence/evidence', facts.scope, more);
  const own = (path: string, more: Record<string, string> = {}) => `${path}?${new URLSearchParams({ rs: '1', brand: String(project.id), period: 'custom', start: week.start, end: week.end, ...more })}`;
  const searches = (more: Record<string, string>) => own('/search/queries', { start: search!.window.start, end: search!.window.end, ...more });
  const net = netSentiment(all);
  const partial = rateable > 0 && rated / rateable < 0.6;
  const spendChange = ads?.change('spend') ?? null;
  const unread = ads?.days.filter(({ read }) => !read).length ?? 0;
  const voiced = voices.reduce((sum, { now }) => sum + now, 0);
  return <section id={`brand-${project.id}`} aria-labelledby={`brand-${project.id}-name`} className="scroll-mt-24 space-y-4">
    <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-white/10 pb-2"><h2 id={`brand-${project.id}-name`} className="text-xl font-semibold text-slate-100">{name}</h2><Link href={own('/')} className={`text-sm ${link}`}>Brand overview</Link></div>
    <Suspense fallback={<Waiting text="Reading orders before suggesting anything." />}><Actions facts={facts} sales={sales} evidence={evidence} own={own} searches={searches} /></Suspense>
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
      <Suspense fallback={<><StatLink label="Order value" value="…" note="Reading orders" /><StatLink label="Orders" value="…" note="Reading orders" /></>}><Orders sales={sales} href={own('/attribution')} /></Suspense>
      <StatLink label="Ad spend (Meta)" value={ads && unread < ads.days.length ? money(ads.totals.spend, ads.currency) : '—'} href={ads ? own('/insights/instagram', { view: 'ads' }) : undefined}
        note={!facts.mayRead ? 'Only for the owner and admins' : !ads ? 'No ad account connected' : <>{unread > 0 && <span className="block text-amber-300">{unread} of {ads.days.length} days not read yet</span>}{spendChange !== null && <span className="block">{spendChange > 0 ? '▲' : spendChange < 0 ? '▼' : '•'} {Math.abs(Math.round(spendChange))}% vs the week before</span>}
          {ads.rates.roas === null ? 'No ads ran' : `Meta counts ${money(ads.totals.value, ads.currency)} of sales from ads`}</>} />
      <StatLink label="Searches for the brand" value={search ? fmt(search.brand.now.impressions) : '—'} href={search ? searches({ kind: 'brand' }) : undefined}
        note={search ? <><Delta current={search.brand.now.impressions} previous={search.brand.before.impressions} baseline={search.window.compared} why="The earlier week was not read from Google." /><span className="block">{span(search.window.start, search.window.end)}, {fmt(search.brand.now.clicks)} clicks</span></> : 'Search Console not connected'} />
      <StatLink label="Mentions" value={fmt(all.items)} href={evidence()} note={<><Delta current={all.items} previous={all.previous} baseline={facts.compared} /><span className="block">{[['article', 'news'], ['post', 'social'], ['video', 'YouTube'], ['audience', 'community']].flatMap(([key, word]) => by[key as 'post'] ? [`${fmt(by[key as 'post'])} ${word}`] : []).join(', ')}</span></>} />
      <StatLink label="Net tone, −100 to +100" value={signed(net)} href={rateable ? evidence({ metric: 'sentiment' }) : undefined}
        note={rateable ? <><span className={partial ? 'block text-amber-300' : 'block'}>{fmt(rated)} of {fmt(rateable)} rated{partial ? ', so it may mislead' : ''}</span>{all.negative > 0 && `${fmt(all.negative)} negative`}</> : 'Nothing to rate'} />
    </div>
    <div className="grid gap-4 lg:grid-cols-3">
      <Suspense fallback={<Waiting text="Reading orders." />}><SalesChannels sales={sales} ads={ads?.totals.value ?? 0} href={own('/attribution')} setup={`/attribution/setup?rs=1&brand=${project.id}`} /></Suspense>
      <Section title="Best sellers" note={styles ? `Average week over the last four, all colours and sizes together. Stock as of ${facts.stockAsOf ? stamp.format(new Date(facts.stockAsOf)) : 'an unknown time'} IST, shops included.` : undefined} action={styles && <Link href={`/planner/products?rs=1&brand=${project.id}`} className={link}>Products</Link>}>
        {styles ? <Table head={['Product', 'A week', 'Stock lasts']} rows={styles.filter(({ weekly }) => weekly > 0).slice(0, 5).map((style) => ({ key: style.name, cells: [style.name, fmt(Math.round(style.weekly)), <span key="cover" className={style.low.weekly >= 10 ? 'text-amber-300' : ''}>{style.cover === null ? '—' : `${style.cover.toFixed(1)} weeks`}{style.low.versions > 0 && style.versions > 1 && <span className="block text-xs">{fmt(style.low.versions)} of {fmt(style.versions)} versions nearly out</span>}</span>] }))} />
          : <p className="text-sm text-slate-400">{!week.latest ? 'Stock is only known as of today, so earlier weeks do not show it.' : <>Not connected for {name}. <Link href={`/planner/setup?rs=1&brand=${project.id}`} className={link}>Connect Sales & Stock</Link></>}</p>}
      </Section>
      <Section title="Share of voice" note={voices.length ? `Within what this app collects for ${name}. It searches for ${name} first, so watch the change and not the size.` : undefined}>
        {voiced ? <Table head={['Named in', 'Items', 'Share']} rows={voices.filter(({ now, own: mine }) => now || mine).toSorted((a, b) => b.now - a.now).map((voice) => ({ key: voice.name, strong: voice.own, cells: [voice.name, <Count key="now" value={voice.now} href={evidence({ q: voice.word })} label={`items naming ${voice.name}`} />, `${Math.round(100 * voice.now / voiced)}%`] }))} />
          : <p className="text-sm text-slate-400">{voices.length ? 'Nobody was named this week.' : <>No competitors are set for {name}. <Link href="/settings" className={link}>Add them in Projects</Link></>}</p>}
      </Section>
    </div>
  </section>;
}

function Table({ head, rows }: { head: string[]; rows: { key: string; strong?: boolean; cells: React.ReactNode[] }[] }) {
  return <table className="w-full text-sm"><thead className="border-b border-white/10 text-xs text-slate-400"><tr>{head.map((title, i) => <th key={title} scope="col" className={`py-1.5 font-medium ${i ? 'pl-3 text-right' : 'text-left'}`}>{title}</th>)}</tr></thead>
    <tbody className="divide-y divide-white/5">{rows.map(({ key, strong, cells }) => <tr key={key} className="align-top">{cells.map((cell, i) => i ? <td key={i} className="py-1.5 pl-3 text-right tabular-nums text-slate-200">{cell}</td>
      : <th key={i} scope="row" className={`py-1.5 text-left ${strong ? 'font-semibold text-slate-100' : 'font-normal text-slate-300'}`}>{cell}</th>)}</tr>)}</tbody></table>;
}

const why = (sales: Exclude<Sales, { state: 'ready' }>) => sales.state === 'off' ? 'Orders not connected' : sales.state === 'hidden' ? 'Only for the owner and admins' : 'Could not be read now';

async function Orders({ sales, href }: { sales: Promise<Sales>; href: string }) {
  const read = await sales;
  if (read.state !== 'ready') return <><StatLink label="Order value" value="—" note={why(read)} /><StatLink label="Orders" value="—" note={why(read)} /></>;
  const { now, before } = read;
  const [value, orders] = [changeOf(now.totals.revenue, before.totals.revenue, before.totals.orders), changeOf(now.totals.orders, before.totals.orders)];
  const against = (change: number | null, earlier: string) => change === null ? `${earlier} the week before` : `${change > 0 ? '▲' : change < 0 ? '▼' : '•'} ${Math.abs(change)}% vs ${earlier} before`;
  return <>
    <StatLink label="Order value" value={money(now.totals.revenue, now.currency)} href={href} note={against(value, money(before.totals.revenue, before.currency))} />
    <StatLink label="Orders" value={fmt(now.totals.orders)} href={href} note={<>{against(orders, fmt(before.totals.orders))}<span className="block">{fmt(now.totals.newCustomers)} new customers</span></>} />
  </>;
}

async function SalesChannels({ sales, ads, href, setup }: { sales: Promise<Sales>; ads: number; href: string; setup: string }) {
  const read = await sales;
  if (read.state !== 'ready') return <Section title="Sales by channel"><p className="text-sm text-slate-400">{read.state === 'failed' ? read.issue : why(read) + '. '}{read.state === 'off' && <Link href={setup} className={link}>Connect them</Link>}</p></Section>;
  const rows = channelsOf(read.now, read.before);
  const paid = rows.find(({ group }) => group === 'Paid')?.revenue ?? 0;
  const claim = overclaim(ads, paid, read.now.totals.revenue);
  return <Section title="Sales by channel" note={`By the last visit before each order.${read.issue ? ` This is an older reading. ${read.issue}` : ''}`} action={<Link href={href} className={link}>Details</Link>}>
    {rows.length ? <Table head={['Channel', 'Orders', 'Order value']} rows={rows.map(({ group, orders, revenue, before }) => { const change = changeOf(orders, before); return { key: group, cells: [CHANNELS[group], <span key="orders">{fmt(orders)}<span className="block text-xs text-slate-400">{change === null ? `${fmt(before)} before` : `${change > 0 ? '+' : ''}${change}%`}</span></span>, money(revenue, read.now.currency)] }; })} />
      : <p className="text-sm text-slate-400">No orders in either week.</p>}
    {claim && <p className="mt-3 text-xs text-amber-300">Meta claims {money(ads, read.now.currency)}, more than {claim === 'all' ? `all orders together (${money(read.now.totals.revenue, read.now.currency)})` : `all paid channels here (${money(paid, read.now.currency)})`}. It also counts people who only saw an ad, or bought days later. The last visit can give ads too little credit, so the truth is likely in between.</p>}</Section>;
}

const OPEN: Record<Kind, string> = { orders: 'See the orders', tone: 'Read them', campaign: 'Open the campaign', adstock: 'See the ads', restock: 'See the products', ads: 'See the ads', promote: 'Choose the product', search: 'See the search' };
async function Actions({ facts, sales, evidence, own, searches }: { facts: WeekFacts; sales: Promise<Sales>; evidence: (more: Record<string, string | undefined>) => string; own: (path: string, more?: Record<string, string>) => string; searches: (more: Record<string, string>) => string }) {
  const read = await sales;
  const list = actionsOf(factsFor(facts, read, read.state === 'ready' ? channelsOf(read.now, read.before) : []));
  const { id } = facts.project;
  const products = `/planner/products?rs=1&brand=${id}`;
  const href = ({ kind, theme, plan }: Action) => ({ orders: own('/attribution'), tone: evidence({ theme, sentiment: 'negative' }), campaign: `/planner/${plan}/workspace?rs=1&brand=${id}`, restock: products, promote: products,
    ads: own('/insights/instagram', { view: 'ads' }), adstock: own('/insights/instagram', { view: 'ads' }), search: facts.search?.missed ? searches({ term: String(facts.search.missed.id) }) : '' })[kind];
  return <div className="panel border-sky-400/30 p-4"><h3 className="font-semibold">Do this week</h3>
    {list.length ? <ol className="mt-2 divide-y divide-white/5">{list.map((action, i) => <li key={action.kind} className="flex gap-3 py-2.5"><span aria-hidden="true" className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-sky-500/20 text-xs font-semibold text-sky-200">{i + 1}</span>
      <div className="min-w-0"><p className="font-medium text-slate-100">{action.title}</p><p className="text-sm text-slate-300">{action.why} <Link href={href(action)} className={link}>{OPEN[action.kind]}</Link></p></div></li>)}</ol>
      : <p className="mt-2 text-sm text-slate-300">Nothing crossed a line that calls for action{read.state === 'ready' ? '' : ', but orders are not part of this check'}.</p>}</div>;
}
