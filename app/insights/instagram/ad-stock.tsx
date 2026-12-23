import Link from 'next/link';
import { stamp } from '@/app/youtube/parts';
import { fmt, link, Section } from '@/components/insight-kit';
import { shiftDay } from '@/lib/search-console/collect';
import { adStockOf, LOW_WEEKS, lowText } from '@/lib/ad-stock';
import type { User } from '@/lib/auth';
import { adsReport } from '@/lib/instagram-ads';
import { intelligenceScope } from '@/lib/intelligence-scope';
import { capabilitiesOf, settingsOf, type Project } from '@/lib/marketing/access';
import { productsFor } from '@/lib/marketing/sources';
import { stylesOf } from '@/lib/week';

const DAYS = 7;
/** Running ads whose product is nearly out of stock. Always the last seven days, whatever period the page shows, because stock is known only as of now. */
export async function AdStock({ project, user }: { project: Project; user: User }) {
  const now = new Date();
  const today = intelligenceScope({ period: 'today' }).end;
  const start = shiftDay(today, 1 - DAYS);
  const [settings, caps, report] = await Promise.all([settingsOf(project.id), capabilitiesOf(user, project), adsReport(project.id, { start, end: today, previousStart: start }, {}, now)]);
  if (!report || !caps.size) return null;
  const { rows, asOf } = settings.enabled && settings.dataMode === 'live' ? await productsFor(project.id, 'live', now) : { rows: [], asOf: null };
  const products = `/planner/products?rs=1&brand=${project.id}`;
  if (!rows.length) return <Section title="Ads and stock" className="mb-4"><p className="text-sm text-slate-400">Connect Sales & Stock to be warned when ads promote products that are nearly sold out. <Link href={`/planner/setup?rs=1&brand=${project.id}`} className={link}>Workspace setup</Link></p></Section>;
  const { running, spend, checked, low, instead } = adStockOf(report.ads, stylesOf(rows, settings.rules, now));
  if (!running) return null;
  const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: report.currency, maximumFractionDigits: 0 });
  const old = stamp.format(new Date(asOf!));
  return <Section title="Ads and stock" className="mb-4" note={`Ads running now that spent in the last ${DAYS} days, against stock as of ${old} IST, shops included.`} action={<Link href={products} className={link}>Products</Link>}>
    {low.length ? <ul className="space-y-3">{low.map(({ style, reason, spend: used, ads }) => <li key={style.name} className="rounded-lg border border-amber-400/30 bg-amber-400/5 p-3 text-sm">
      <p className="font-medium text-amber-100">{style.name}: pause its ads or restock it</p>
      <p className="mt-0.5 text-slate-300">{lowText({ style, reason })} {fmt(ads.length)} running {ads.length === 1 ? 'ad' : 'ads'} spent {money.format(used)} on it.</p>
      <details className="mt-1.5 text-xs"><summary className="cursor-pointer text-sky-300">Which {ads.length === 1 ? 'ad' : 'ads'}</summary><ul className="mt-1 space-y-1 text-slate-400">{ads.slice(0, 20).map((ad) => <li key={ad.id} className="break-words">{ad.url ? <a href={ad.url} target="_blank" rel="noreferrer" className={link}>{ad.name}</a> : ad.name} · {money.format(ad.spend)} · {ad.campaign}</li>)}{ads.length > 20 && <li>and {fmt(ads.length - 20)} more</li>}</ul></details></li>)}</ul>
      : <p className="text-sm text-emerald-300">{checked ? 'No running ad that could be checked promotes a product that is nearly out of stock.' : 'None of the running ads could be checked.'}</p>}
    {instead.length > 0 && <p className="mt-3 text-sm text-slate-300"><span className="text-slate-400">Much stock and no ad that names it:</span> {instead.map(({ name, excess }) => `${name} (${fmt(excess)} more than ${settings.rules.targetWeeks} weeks need)`).join(', ')}.</p>}
    <p className="mt-3 text-xs text-slate-500">{Math.round(100 * checked / spend)}% of the {money.format(spend)} spent by {fmt(running)} running ads could be checked. The product is read from the names of the ad, ad set and campaign. The others, such as catalogue ads, name none, or its stock is not known. “Nearly out” means under {LOW_WEEKS} weeks of stock, or under a week for the sizes behind half of its sales. Ads that offer to notify people are left out.</p>
  </Section>;
}
