import { eq } from 'drizzle-orm';
import { adStockOf } from '@/lib/ad-stock';
import { AttributionError, connectedBrands, inTime, readAttribution, type Attribution } from '@/lib/attribution';
import type { User } from '@/lib/auth';
import { getBenchmarkEntities } from '@/lib/data';
import { getDb } from '@/lib/db';
import { campaignPlans, marketingCampaigns, type projects } from '@/lib/db/schema';
import { adsReport } from '@/lib/instagram-ads';
import { brandContext } from '@/lib/intelligence-context';
import { baselines, getBrandPulse, namedCounts } from '@/lib/intelligence-query';
import { intelligenceScope } from '@/lib/intelligence-scope';
import { capabilitiesOf, settingsOf } from '@/lib/marketing/access';
import { productsFor } from '@/lib/marketing/sources';
import { STATUSES } from '@/lib/marketing/workflow';
import { rank, rateable, tally } from '@/lib/portfolio';
import { shiftDay } from '@/lib/search-console/collect';
import { addCompared, findRows, propertyOf, queryRows, split, windowOf } from '@/lib/search-console/report';
import { themeLabel } from '@/lib/themes';
import { rivalsOf, stylesOf, type Facts, type Week } from '@/lib/week';

type Project = typeof projects.$inferSelect;
export type Sales = { state: 'ready'; now: Attribution; before: Attribution; issue?: string } | { state: 'off' | 'hidden' } | { state: 'failed'; issue: string };

/** The orders of both weeks. One after the other, because the CDP limits how often it can be asked. Never rejects for a reason the CDP gives. */
export async function salesOf(projectId: number, week: Week, today: string, mayRead: boolean): Promise<Sales> {
  if (!mayRead) return { state: 'hidden' };
  if (!(projectId in await connectedBrands())) return { state: 'off' };
  try {
    const [now, before] = await inTime((async () => [
      await readAttribution(projectId, week, { today }), await readAttribution(projectId, { start: week.previousStart, end: week.previousEnd }, { today }),
    ])());
    return { state: 'ready', now: now.data, before: before.data, issue: now.issue ?? before.issue };
  } catch (error) {
    if (error instanceof AttributionError) return { state: 'failed', issue: error.message };
    throw error;
  }
}

/** Google finishes counting two or three days late, so the search week is the last seven days it has finished, never after the week shown. */
async function searchOf(projectId: number, week: Week) {
  const property = await propertyOf(projectId);
  if (!property?.readAt || !property.finalDay) return null;
  const end = property.finalDay < week.end ? property.finalDay : week.end;
  const window = windowOf(property, { start: shiftDay(end, -6), end });
  if (!window) return null;
  const [rows, [total]] = await Promise.all([queryRows(projectId, window), split(projectId, 'total', window)]);
  const brand = addCompared(rows.filter(({ kind }) => kind === 'brand'));
  const missed = findRows(rows, window).clicks[0];
  return { window, brand, total: total ?? null, missed: missed ? { id: missed.id, query: missed.query, ...missed.now } : null };
}

async function campaignsOf(projectId: number, today: string) {
  const rows = await (await getDb()).select({ id: campaignPlans.id, name: campaignPlans.name, start: campaignPlans.startDate, status: marketingCampaigns.status, mode: marketingCampaigns.dataMode, product: marketingCampaigns.product })
    .from(campaignPlans).innerJoin(marketingCampaigns, eq(marketingCampaigns.planId, campaignPlans.id)).where(eq(campaignPlans.projectId, projectId));
  const real = rows.filter(({ mode, status }) => mode === 'live' && status !== 'cancelled');
  return {
    planned: real.filter(({ status }) => status !== 'completed').map(({ product }) => product.name),
    due: real.flatMap(({ id, name, start, status }) => start && start >= today && start <= shiftDay(today, 7) && ['draft', 'in_review', 'rejected'].includes(status) ? [{ id, name, start, status: STATUSES[status as keyof typeof STATUSES] }] : []),
  };
}

/** Everything about a brand's week but its orders, which take longer to read. */
export async function weekFacts(project: Project, user: User, week: Week, today: string, now: Date, mayRead: boolean) {
  const context = await brandContext(project, intelligenceScope({ brand: String(project.id), period: 'custom', start: week.start, end: week.end }, now), user);
  const [pulse, compared, entities, search, campaigns, settings, caps, ads] = await Promise.all([
    getBrandPulse(context), baselines(context), getBenchmarkEntities(project.id), searchOf(project.id, week), campaignsOf(project.id, today), settingsOf(project.id), capabilitiesOf(user, project),
    // Meta's days: the week before is asked for with it, so both are read at once.
    mayRead ? adsReport(project.id, { start: week.start, end: week.end, previousStart: week.previousStart }, {}, now) : null,
  ]);
  const { own, rivals } = rivalsOf(entities);
  const names = own && rivals.length ? [own, ...rivals].map(({ name, keywords }) => ({ name, keywords: keywords.map((word) => word.trim()).filter(Boolean) })) : [];
  const counted = names.length ? await namedCounts(context, names.flatMap(({ keywords }) => keywords)) : [];
  const voices = names.map(({ name, keywords }, i) => {
    // One keyword stands for the brand, the one found most, so that the count equals the items behind its link.
    const best = keywords.map((word) => ({ word, ...counted.filter((row) => row.name === word).reduce((sum, row) => ({ now: sum.now + row.now, before: sum.before + row.before }), { now: 0, before: 0 }) })).toSorted((a, b) => b.now - a.now)[0];
    return { name, own: i === 0, word: best?.word ?? name, now: best?.now ?? 0, before: best?.before ?? 0 };
  });
  // Stock is known as of today only, so an earlier week shows none.
  const stock = week.latest && caps.size > 0 && settings.enabled && settings.dataMode === 'live' ? await productsFor(project.id, 'live', now) : null;
  const styles = stock?.rows.length ? stylesOf(stock.rows, settings.rules, now) : null;
  const sides = pulse.filter(({ section }) => section === 'side');
  const all = tally(sides);
  const steady = compared.base && (compared.video || !sides.some(({ kind }) => kind === 'video'));
  return {
    project, scope: context.scope, mayRead, all, rated: rateable(all) - all.unclassified, rateable: rateable(all), compared: steady, by: Object.fromEntries(sides.map(({ kind, items }) => [kind, items])) as Partial<Record<'article' | 'post' | 'video' | 'audience', number>>,
    themes: rank(pulse.filter(({ section }) => section === 'theme')).filter(({ label }) => label !== 'other').map(({ label, items, negative }) => ({ theme: label, label: themeLabel(label), items, negative })),
    voices, search, campaigns, ads, settings,
    styles, adStock: styles && ads ? adStockOf(ads.ads, styles) : null, stockAsOf: stock?.asOf ?? null,
  };
}
export type WeekFacts = Awaited<ReturnType<typeof weekFacts>>;

/** The same facts in the shape the rules read. */
export function factsFor(facts: WeekFacts, sales: Sales, channels: NonNullable<Facts['orders']>['channels']): Facts {
  const { ads, search } = facts;
  return {
    orders: sales.state === 'ready' ? { now: sales.now.totals.orders, before: sales.before.totals.orders, channels } : null,
    tone: facts.themes, due: facts.campaigns.due, planned: facts.campaigns.planned, styles: facts.styles, targetWeeks: facts.settings.rules.targetWeeks,
    ads: ads && { ...ads.totals, campaigns: ads.campaigns.map(({ name, spend, value }) => ({ name, spend, value })) },
    adStock: facts.adStock, search: search?.missed ?? null,
  };
}
