import Link from 'next/link';
import { ExternalLink } from 'lucide-react';
import { Section, StatLink, fmt, link } from '@/components/insight-kit';
import { InstagramDailyChart } from '@/components/instagram-daily-chart';
import { changeText, percent, type InstagramView } from '@/components/instagram-report';
import { SubmitButton } from '@/components/submit-button';
import { LoadAdReach } from '@/components/load-ad-reach';
import type { AdReach } from '@/lib/instagram-ad-reach';
import { adPlatforms, type AdAccountChoice, type AdFigures, type AdPlatform, type AdsReport, type adRates } from '@/lib/instagram-ads';

const colors: Record<AdPlatform, string> = { instagram: '#3987e5', facebook: '#d95926', other: '#199e70' };
const heads = 'border-b border-white/10 text-xs text-slate-400';
const tab = (on: boolean) => `rounded-md px-3 py-1.5 ${on ? 'bg-sky-500/20 text-sky-200' : 'bg-white/5 text-slate-300 hover:text-slate-100'}`;
const started = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
const read = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
const istDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata' });
const statuses: Record<string, string> = { ACTIVE: 'Running', PAUSED: 'Paused', CAMPAIGN_PAUSED: 'Campaign paused', ADSET_PAUSED: 'Ad set paused', ARCHIVED: 'Archived', DELETED: 'Deleted',
  PENDING_REVIEW: 'In review', IN_PROCESS: 'In review', DISAPPROVED: 'Rejected', WITH_ISSUES: 'Has issues' };
/** Meta’s own page of a campaign, with its ads. It opens only for people with access to the ad account. */
const adsManager = (accountId: string, campaignId: string) => `https://adsmanager.facebook.com/adsmanager/manage/ads?act=${accountId.replace('act_', '')}&selected_campaign_ids=${campaignId}`;
const dayLabel = (day: string) => started.format(new Date(`${day}T00:00:00+05:30`));
const times = (value: number | null) => value === null ? '—' : `${value.toFixed(2)}×`;

type Figures = AdFigures & ReturnType<typeof adRates> & { reach: number | null };
const columns = {
  spend: 'Spend', purchases: 'Purchases', value: 'Purchase value', roas: 'ROAS', costPerPurchase: 'Cost per purchase', reach: 'Reach', impressions: 'Impressions', clicks: 'Link clicks', clickRate: 'Click rate',
} as const;
type Column = keyof typeof columns;

/** `tracked` is false when Meta credits no purchase at all, so a missing connection does not read as a ROAS of zero. */
function formatter(currency: string, tracked: boolean) {
  const whole = new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 0 });
  const money = (value: number | null) => value === null ? '—' : whole.format(value);
  const cell = (key: Column, row: Figures) => !tracked && ['purchases', 'value', 'roas', 'costPerPurchase'].includes(key) ? '—'
    : key === 'roas' ? times(row.roas) : key === 'clickRate' ? percent(row.clickRate) : key === 'spend' || key === 'value' || key === 'costPerPurchase' ? money(row[key]) : key === 'reach' ? fmt(row.reach) : fmt(Math.round(row[key]));
  return { money, cell };
}

const errors: Record<string, string> = {
  access: 'Meta no longer gives this token access to that ad account.', used: 'That ad account already belongs to another brand.',
  currency: 'That ad account uses another currency, so its spend cannot be added to this brand’s.',
};

type Props = {
  data: AdsReport | null; allowed: boolean; choices: { issue?: string; accounts: AdAccountChoice[] } | null; platform?: AdPlatform; campaign?: string; day?: string; /** Views from ads on the chosen day, as the Overview chart shows them. */ barViews?: number; reach: AdReach | null; reachEndpoint: string; sort?: string; error?: string; editable: boolean;
  projectId: number; brand: string; handle: string; choose: (form: FormData) => Promise<void>; showAll?: boolean;
  links: { view: (view: InstagramView, filters?: Record<string, string | undefined>) => string };
};

function Choose({ data, choices, allowed, projectId, brand, handle, choose, links, error }: Props) {
  const spent = ({ spend, currency }: AdAccountChoice) => spend === null ? 'Recent spend unknown' : spend
    ? `${new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 0 }).format(spend)} spent in the last 90 days` : 'No ads in the last 90 days';
  return <Section title={`Choose the ad accounts of ${brand}`} note="Tick every account that runs this brand’s ads. Agilitas Brand Intelligence adds them together. It only reads ads, and cannot change, pause or pay for them." className="mb-5">
    {error && <p role="alert" className="mb-3 text-sm text-rose-300">{errors[error] ?? errors.access}</p>}
    {!data && !allowed ? <p className="text-sm text-slate-300">An admin can connect an ad account here.</p>
      : !choices ? <p className="text-sm text-slate-300">This handle has no Meta token. <Link href="/social-accounts" className={link}>Add one for the handle</Link>.</p>
        : <>
          {choices.issue && <p className="mb-3 text-sm text-amber-300">Meta did not let the saved token list ad accounts ({choices.issue}). The token needs the <code>ads_read</code> permission.
            Save the new token for this handle under <Link href="/social-accounts#add-account" className="underline">Social accounts</Link>, or under <Link href="/impostazioni/fonti" className="underline">Sources</Link> when the handle uses the shared token.</p>}
          {!choices.issue && !choices.accounts.length && <p className="text-sm text-slate-300">The token can read ads, but its owner has no ad account. Ask for access to the brand’s ad account in Meta Business settings.</p>}
          {choices.accounts.length > 0 && <form action={choose}>
            <input type="hidden" name="projectId" value={projectId} /><input type="hidden" name="handle" value={handle} /><input type="hidden" name="returnTo" value={links.view('ads')} />
            <fieldset><legend className="sr-only">Ad accounts</legend><ul className="max-h-96 divide-y divide-white/5 overflow-auto rounded-lg border border-[var(--border)]">
              {choices.accounts.map((account) => <li key={account.id}><label className={`flex items-start gap-3 px-3 py-2 text-sm ${account.taken ? 'opacity-50' : 'cursor-pointer hover:bg-white/5'}`}>
                <input type="checkbox" name="accountId" value={account.id} defaultChecked={account.connected} disabled={account.taken} className="mt-1 size-4 shrink-0 accent-sky-500" />
                <span className="min-w-0"><span className="break-words text-slate-100">{account.name}</span>
                  <span className="block text-xs text-slate-400">{[account.taken ? 'Used by another brand' : spent(account), account.currency, account.id.slice(4)].join(' · ')}</span></span></label></li>)}</ul></fieldset>
            <div className="mt-3 flex flex-wrap items-center gap-4">
              <SubmitButton className="rounded-lg bg-sky-500 px-4 py-2 text-sm font-medium text-slate-950" pendingLabel="Saving…">Save ad accounts</SubmitButton>
              {data && <Link href={links.view('ads')} className={link}>Cancel</Link>}
              {data && <span className="text-xs text-slate-400">Unticking an account removes its figures from Agilitas Brand Intelligence. Nothing changes in Meta.</span>}
            </div>
          </form>}
        </>}
  </Section>;
}

export function InstagramAds(props: Props) {
  const { data, platform, campaign, day: chosenDay, barViews, reach, reachEndpoint, sort, links, choices, editable, showAll } = props;
  if (!data) return <Choose {...props} />;
  const { totals, rates, change, days, currency } = data;
  const tracked = data.campaigns.some(({ purchases, value }) => purchases || value) || data.platforms.some(({ purchases, value }) => purchases || value);
  const { money, cell } = formatter(currency, tracked);
  const order: Column | 'started' = sort === 'started' || Object.hasOwn(columns, sort ?? '') ? sort as Column | 'started' : 'spend';
  const sorted = data.ads.map((ad) => ({ ...ad, reach: reach?.ads[ad.id] ?? null })).sort((a, b) => order === 'started' ? (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0) : (b[order] ?? -1) - (a[order] ?? -1) || b.spend - a.spend);
  const shown = showAll ? sorted : sorted.slice(0, 50);
  const missing = days.filter((day) => !day.read).length;
  const firstDay = days[0]?.day ?? '';
  const fresh = data.ads.filter(({ createdAt }) => createdAt && istDay.format(createdAt) >= firstDay).length;
  const filter = (next: Record<string, string | undefined>) => links.view('ads', { network: platform, adcampaign: campaign, adday: chosenDay, sort: order === 'spend' ? undefined : order, all: showAll ? '1' : undefined, ...next });
  const versus = (key: keyof AdFigures) => { const value = change(key); return value === null ? undefined : `${changeText(value)} vs the period before`; };
  const onInstagram = data.platforms.find(({ id }) => id === 'instagram')?.impressions ?? 0;
  const campaignName = data.campaigns.find(({ id }) => id === campaign)?.name;
  const keys = Object.keys(columns) as Column[];
  const cells = (row: Figures) => keys.map((key) => <td key={key} className="whitespace-nowrap px-2 py-2 text-right tabular-nums">{cell(key, row)}</td>);
  const symbol = new Intl.NumberFormat('en-IN', { style: 'currency', currency }).formatToParts(0).find(({ type }) => type === 'currency')?.value ?? currency;
  const checked = data.accounts.flatMap(({ checkedAt }) => checkedAt ? [checkedAt] : []).sort((a, b) => a.getTime() - b.getTime())[0];

  return <>
    {choices && <Choose {...props} />}
    <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
      <nav aria-label="Where the ads were shown" className="flex flex-wrap gap-1">{([undefined, ...Object.keys(adPlatforms)] as (AdPlatform | undefined)[]).map((key) =>
        <Link key={key ?? 'all'} href={filter({ network: key })} aria-current={platform === key ? 'page' : undefined} className={tab(platform === key)}>{key ? adPlatforms[key] : 'All placements'}</Link>)}</nav>
      {campaign && <Link href={filter({ adcampaign: undefined })} className={link}>Campaign: {campaignName ?? 'not in this period'} · clear</Link>}
      {chosenDay && <Link href={filter({ adday: undefined })} className={link}>Day: {dayLabel(chosenDay)} · show the whole period</Link>}
      <span className="ml-auto flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2"><span className="text-xs text-slate-400">{data.accounts.map(({ name }) => name).join(', ')}</span>
        {editable && !choices && <Link href={links.view('ads', { connect: '1' })} className="rounded-md border border-[var(--border)] px-3 py-1.5 text-slate-200 hover:bg-white/5">Change ad accounts</Link>}</span>
    </div>
    {missing > 0 && <p className="mb-4 text-sm text-amber-300">{missing} of {days.length} days have not been read yet, so these totals are too low. Agilitas Brand Intelligence reads the rest in the background, newest days first. A large account can take half an hour.</p>}
    {!missing && !data.campaigns.length && !data.platforms.length && <p className="mb-4 text-sm text-amber-300">{data.accounts.length > 1 ? 'These ad accounts' : 'This ad account'} ran no ads in this period. {editable && !choices ? 'If the brand did advertise, choose another account under Change ad accounts.' : ''}</p>}
    {reach?.pending && data.ads.length > 0 && <LoadAdReach key={reachEndpoint} endpoint={reachEndpoint} />}
    {!reach?.pending && reach?.issue && <p className="mb-4 text-sm text-amber-300">Meta did not give the reach of some ads: {reach.issue}</p>}
    {totals.spend > 0 && !tracked && <p className="mb-4 text-sm text-slate-300">Meta credits no purchases to these ads, so there is no ROAS. This happens when the ad account does not receive the store’s purchases, or when the ads do not aim at sales.</p>}

    <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatLink label="Spend" value={money(totals.spend)} note={versus('spend')} />
      <StatLink label="ROAS, as Meta counts it" value={tracked ? times(rates.roas) : '—'} note={tracked && data.previousRoas !== null ? `${times(data.previousRoas)} in the period before` : 'Purchase value ÷ spend'} />
      <StatLink label="Purchase value" value={tracked ? money(totals.value) : '—'} note={tracked ? versus('value') : undefined} />
      <StatLink label="Purchases" value={tracked ? fmt(Math.round(totals.purchases)) : '—'} note={tracked && rates.costPerPurchase !== null ? `${money(rates.costPerPurchase)} spent per purchase` : undefined} />
      <StatLink label="Ads that ran" value={fmt(data.ads.length)} note={`${fmt(fresh)} created in this period`} />
      <StatLink label="Impressions" value={fmt(totals.impressions)} note={[reach?.total && `${fmt(reach.total)} people reached, ${(totals.impressions / reach.total).toFixed(1)} times each on average`, versus('impressions')].filter(Boolean).join('. ') || undefined} />
      <StatLink label="Cost per 1,000 impressions" value={money(rates.costPerThousand)} />
      <StatLink label="Link clicks" value={fmt(totals.clicks)} note={`${percent(rates.clickRate)} of impressions`} />
    </div>
    {tracked && <p className="mb-5 text-xs text-slate-400">Meta credits a sale to an ad when the buyer saw or clicked it shortly before. A buyer who would have bought anyway counts too, so this ROAS is usually higher than the store’s own sales suggest. Meta keeps adding purchases for up to 28 days, so the latest days still rise.</p>}

    <div className="mb-5"><InstagramDailyChart title="Ads by day" note={`Days follow the ad account’s time zone (${data.timezones.join(', ')}).`}
      rows={days.map((day) => ({ day: day.day, href: day.impressions || day.spend ? `${filter({ adday: day.day })}#ads-list` : undefined, counting: day.counting, values: day.read ? { ...Object.fromEntries(Object.entries(day.spendOn).map(([key, value]) => [key, Math.round(value)])),
        value: Math.round(day.value), roas: day.spend ? Math.round(100 * day.value / day.spend) / 100 : null, purchases: day.purchases, impressions: day.impressions } : {} }))}
      views={[
        { id: 'spend', label: 'Spend', opens: true, series: (Object.keys(adPlatforms) as AdPlatform[]).filter((key) => platform ? key === platform : data.platforms.some(({ id }) => id === key)).map((key) => ({ key, label: `${adPlatforms[key]} (${symbol})`, color: colors[key] })) },
        ...(tracked ? [{ id: 'value', label: 'Purchase value', opens: true, series: [{ key: 'value', label: `Purchase value (${symbol})`, color: colors.instagram }] },
          { id: 'roas', label: 'ROAS', opens: true, series: [{ key: 'roas', label: 'ROAS', color: colors.instagram }] }, { id: 'purchases', label: 'Purchases', opens: true, series: [{ key: 'purchases', label: 'Purchases', color: colors.instagram }] }] : []),
        { id: 'impressions', label: 'Impressions', opens: true, series: [{ key: 'impressions', label: 'Impressions', color: colors.instagram }] },
      ]} /></div>

    {([['Where the ads were shown', 'Placement', data.platforms.map((row) => ({ ...row, reach: reach?.platforms[row.id as AdPlatform] ?? null, name: adPlatforms[row.id as AdPlatform], href: `${filter({ network: row.id })}#ads-list`, meta: undefined, on: row.id === platform }))],
      ['Campaigns', 'Campaign', data.campaigns.map((row) => ({ ...row, reach: reach?.campaigns[row.id] ?? null, href: `${filter({ adcampaign: row.id })}#ads-list`, meta: row.id ? adsManager(row.accountId, row.id) : undefined, on: row.id === campaign }))]] as const).map(([title, name, rows]) =>
      <Section key={title} title={title} note={name === 'Campaign' ? 'A campaign’s name lists its ads below. “Ads Manager” opens it in Meta, if you have access to the ad account.' : undefined} className="mb-5">{rows.length ? <div className="max-h-96 overflow-auto"><table className="w-full text-sm"><thead className={heads}><tr><th scope="col" className="py-2 pr-3 text-left font-medium">{name}</th>
        {keys.map((key) => <th key={key} scope="col" className="px-2 text-right font-medium">{columns[key]}</th>)}</tr></thead>
        <tbody className="divide-y divide-white/5">{rows.map((row) => <tr key={row.id} className={row.on ? 'bg-sky-500/10' : undefined}><th scope="row" className="min-w-40 max-w-80 py-2 [overflow-wrap:anywhere] pr-3 text-left font-normal"><Link href={row.href} aria-current={row.on ? 'true' : undefined} className={link}>{row.name}</Link>
          {row.meta && <a href={row.meta} target="_blank" rel="noreferrer" aria-label={`Open ${row.name} in Meta Ads Manager`} className="block text-xs text-slate-400 hover:text-sky-300">Ads Manager<ExternalLink className="ml-1 inline size-3" /></a>}</th>{cells(row)}</tr>)}</tbody></table></div>
        : <p className="text-sm text-slate-400">No ads ran in this period.</p>}</Section>)}

    <div id="ads-list" className="scroll-mt-24"><Section title={['Ads', campaign && `in ${campaignName ?? 'this campaign'}`, platform && `on ${platform === 'other' ? 'other placements' : adPlatforms[platform]}`, chosenDay && `on ${dayLabel(chosenDay)}`].filter(Boolean).join(' ')}
      note={`Click a column to sort by it. An ad’s name opens the ad. Reach counts each person once, so the reach of several ads does not add up.${chosenDay ? ' The share under Impressions is the ad’s part of all impressions in this list.' : ''}`}
      action={(campaign || platform || chosenDay) && <Link href={`${filter({ adcampaign: undefined, network: undefined, adday: undefined })}#ads-list`} className={link}>Clear filters</Link>}>
      {chosenDay && !campaign && onInstagram > 0 && barViews !== undefined && <div className="mb-4 rounded-lg border border-[var(--border)] p-3 text-sm">
        <p><strong className="tabular-nums">{fmt(barViews)}</strong> views from ads in the Account by day chart · <strong className="tabular-nums">{fmt(onInstagram)}</strong> Instagram impressions of these ads</p>
        <p className="mt-1 text-xs text-slate-400">These two do not match exactly. Meta gives impressions for each ad, but not views, and it counts the two differently. The chart’s day runs from 13:30 to 13:30 IST and covers this handle only. The ads’ day runs from midnight in the ad account’s time zone, and the ad account can also run ads for other handles.</p></div>}
      {shown.length ? <div className="overflow-x-auto"><table className="w-full text-sm"><thead className={heads}><tr className="align-bottom">
        <th scope="col" aria-sort={order === 'started' ? 'descending' : undefined} className="py-2 pr-3 text-left font-medium"><Link href={filter({ sort: 'started' })} className={order === 'started' ? 'text-sky-300' : 'hover:text-sky-300'}>Ad, newest first</Link></th>
        {keys.map((key) => <th key={key} scope="col" aria-sort={order === key ? 'descending' : undefined} className="px-2 text-right font-medium"><Link href={filter({ sort: key === 'spend' ? undefined : key })} className={order === key ? 'text-sky-300' : 'hover:text-sky-300'}>{columns[key]}</Link></th>)}</tr></thead>
        <tbody className="divide-y divide-white/5">{shown.map((ad) => <tr key={ad.id} className="align-top"><th scope="row" className="min-w-56 max-w-80 py-2 [overflow-wrap:anywhere] pr-3 text-left font-normal">
          {ad.url ? <a href={ad.url} target="_blank" rel="noreferrer" className={`${link}`}>{ad.name}<ExternalLink className="ml-1 inline size-3 text-slate-500" /></a> : <span>{ad.name}</span>}
          <span className="block text-xs text-slate-400">{[ad.createdAt && `Created ${started.format(ad.createdAt)}`, ad.status && (statuses[ad.status] ?? ad.status.toLowerCase().replaceAll('_', ' ')), ad.campaign].filter(Boolean).join(' · ')}</span></th>{keys.map((key) => <td key={key} className="whitespace-nowrap px-2 py-2 text-right tabular-nums">{cell(key, ad)}
            {chosenDay && key === 'impressions' && totals.impressions > 0 && <span className="block text-xs text-slate-400">{percent(100 * ad.impressions / totals.impressions)}</span>}</td>)}</tr>)}</tbody></table></div>
        : <p className="text-sm text-slate-400">No ads ran in this period.</p>}
      {sorted.length > shown.length && <p className="mt-3 text-sm"><Link href={filter({ all: '1' })} className={link}>Show all {fmt(sorted.length)} ads</Link></p>}
    </Section></div>

    <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-400">
      {checked && <span>Ads read {read.format(checked)} IST</span>}
    </div>
    {data.accounts.filter(({ issue }) => issue).map((account) => <p key={account.accountId} className="mt-2 text-sm text-amber-300">{account.name}: {account.issue}</p>)}
  </>;
}
