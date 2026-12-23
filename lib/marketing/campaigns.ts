import { and, asc, desc, eq, gte, inArray, lt, lte, ne, sql } from 'drizzle-orm';
import { guideOf } from '@/lib/brand-guide';
import { brandName } from '@/lib/brand-name';
import { checksOf, isChannel, sourcesOf } from '@/lib/campaign-content';
import { getDb, getMeta, type DB } from '@/lib/db';
import { campaignContent, campaignPlans, marketingApprovals, marketingCampaigns, marketingConcepts, marketingEvents, marketingJobs, marketingVersions, projects } from '@/lib/db/schema';
import { audit, settingsOf, type Actor } from './access';
import { segment, type AudienceCounts } from './audience';
import { effectKey, effectOf, type Effect } from './effect';
import { CALC_VERSION, contributionOf, incremental, reconcile, rupees, unitContribution, type SaleRecord } from './metrics';
import { checkOffer, costsOf, holds, type Issue, type Product } from './products';
import { rulesFor, sampleBuyers, sampleProfiles } from './sample';
import { productsFor, type SalesRead } from './sources';
import { clashes, fingerprintOf, materialOf, MESSAGES, REVIEWS, mayMove, statusNow, STATUSES, STUDIO, type Brief, type Capability, type Evidence, type ReviewKind, type Status } from './workflow';

/** Something the person can put right. Its message is shown to them. */
export class MarketingError extends Error {}
const refuse = (message: string): never => { throw new MarketingError(message); };
const need = (actor: Actor, capability: Capability) => { if (!actor.caps.has(capability)) refuse(`You do not have the “${capability}” role for this brand. An admin can give it in the workspace setup.`); };
type Tx = Parameters<Parameters<DB['transaction']>[0]>[0];
const BATCH = 1500;
/** A hand-over without an answer for this long is treated as unknown, never sent again by itself. */
const LOST_AFTER = 10 * 60_000;

/** A campaign of the actor's own brand with everything that belongs to it. Another brand's campaign is not found. */
export async function openCampaign(actor: Actor, planId: number) {
  const db = await getDb();
  const [project] = await db.select().from(projects).where(eq(projects.id, actor.projectId));
  return project ? load(db, project, planId, { settings: await settingsOf(project.id), guide: await guideOf(project) }) : null;
}
/** The same campaign again inside a transaction, locked, so that two people cannot change it at once. */
async function lock(tx: Tx, { project, settings, guide }: Pick<Campaign, 'project' | 'settings' | 'guide'>, planId: number) {
  await tx.execute(sql`SELECT 1 FROM campaign_plans WHERE id = ${planId} FOR UPDATE`);
  return await load(tx, project, planId, { settings, guide }) ?? refuse('Campaign not found.');
}
type Around = { settings: Awaited<ReturnType<typeof settingsOf>>; guide: Awaited<ReturnType<typeof guideOf>> };
async function load(db: DB | Tx, project: typeof projects.$inferSelect, planId: number, { settings: chosen, guide }: Around) {
  const [plan] = await db.select().from(campaignPlans).where(and(eq(campaignPlans.id, planId), eq(campaignPlans.projectId, project.id)));
  if (!plan) return null;
  const [head] = await db.select().from(marketingCampaigns).where(eq(marketingCampaigns.planId, planId));
  const settings = { ...chosen, rules: rulesFor(head?.dataMode ?? chosen.dataMode, chosen.rules) };
  const pieces = await db.select().from(campaignContent).where(eq(campaignContent.planId, planId)).orderBy(asc(campaignContent.id));
  const concepts = await db.select().from(marketingConcepts).where(eq(marketingConcepts.planId, planId)).orderBy(asc(marketingConcepts.letter));
  const approvals = await db.select().from(marketingApprovals).where(eq(marketingApprovals.planId, planId)).orderBy(asc(marketingApprovals.id));
  const fingerprint = head ? fingerprintOf({ plan, brief: head.brief, product: head.product, pieces, concepts }) : null;
  return { plan, project, head: head ?? null, pieces, concepts, approvals, settings, guide, fingerprint, status: head && fingerprint ? statusNow(head, fingerprint) : 'draft' as Status };
}
export type Campaign = NonNullable<Awaited<ReturnType<typeof openCampaign>>>;
type Started = Campaign & { head: NonNullable<Campaign['head']>; fingerprint: string };
const started = (campaign: Campaign | null): Started => campaign?.head && campaign.fingerprint ? campaign as Started : refuse('Save the product, offer and audience first.');

/** Everyone whose words or figures are in the campaign. None of them may sign it off. */
export const authorsOf = ({ plan, head, pieces, concepts }: Campaign) => new Set([plan.createdBy, head?.updatedBy, head?.submittedBy, ...pieces.map(({ updatedBy }) => updatedBy), ...concepts.map(({ updatedBy }) => updatedBy)].filter((id): id is number => typeof id === 'number'));

const seedOf = (planId: number) => `campaign-${planId}`;
/** Made-up people of a sample campaign, without those who opted out since. */
export function sampleSegment(projectId: number, planId: number, rules: Brief['audience']) {
  return segment(sampleProfiles(projectId), rules, seedOf(planId));
}
const countsOf = (all: ReturnType<typeof segment>): AudienceCounts => ({ total: all.total, leftOut: all.leftOut, reasons: all.reasons, eligible: all.eligible, a: all.a, b: all.b, holdout: all.holdout });

/** The offer, words, pictures and people checked against what the sources say now. */
export async function checkCampaign(campaign: Campaign, now = new Date(), products?: Product[]) {
  const { plan, head, pieces, concepts, settings, guide, project } = started(campaign);
  const { brief } = head;
  const list = products ?? (await productsFor(project.id, head.dataMode, now)).products;
  const product = list.find((entry) => holds(entry, brief.article));
  const offer = product ? checkOffer(product, settings.rules, brief, now) : null;
  const issues: Record<ReviewKind, Issue[]> = { brand: [], stock: [], customer: [], budget: [] };
  const stop = (kind: ReviewKind, text: string) => issues[kind].push({ blocks: true, text });
  if (!offer) stop('stock', 'The product is no longer in the stock data.');
  else {
    issues.stock.push(...offer.issues);
    if (product!.price !== head.product.price) stop('stock', `The price changed from ${rupees(head.product.price)} to ${rupees(product!.price)} since the brief was saved. Save the offer again.`);
    if (product!.versions && !head.product.versions) stop('stock', `The offer was saved for one colour and size only (${brief.article}). Save it again to cover all ${product!.versions.articles.length}.`);
    else if (product!.cost !== head.product.cost) stop('stock', 'The cost of goods changed since the brief was saved. Save the offer again.');
  }
  if (brief.budget <= 0) issues.budget.push({ blocks: false, text: 'No budget is set, so only the discount is counted as a cost.' });
  if (!plan.startDate || !plan.endDate) stop('customer', 'Set the first and last day.');
  let audience: AudienceCounts | null = null;
  if (head.dataMode === 'sample') {
    audience = countsOf(sampleSegment(project.id, plan.id, brief.audience));
    if (audience.a < 50 || audience.b < 50) stop('customer', 'Too few people are left to message.');
    if (audience.holdout < 50) stop('customer', 'Hold back at least 50 people, or nobody can tell what the campaign added.');
  } else if (!brief.audience.segmentId) stop('customer', 'Enter the CDP segment the campaign is for.');
  else issues.customer.push({ blocks: false, text: 'Consent, opt-outs and the held-back group are set in the CDP. Check them there before you approve.' });
  const names = [brandName(project.name), head.product.name];
  const sources = [...sourcesOf(plan, guide), ...offerFacts(campaign)];
  for (const letter of ['A', 'B'] as const) {
    const concept = concepts.find((entry) => entry.letter === letter);
    if (!concept?.idea) { stop('brand', `Idea ${letter} is not written yet.`); continue; }
    for (const { ref, until } of concept.assets) if (until && plan.endDate && until < plan.endDate) stop('brand', `The right to use “${ref}” ends on ${until}, before the campaign does.`);
    for (const channel of MESSAGES) if (!pieces.some((piece) => piece.concept === letter && piece.channel === channel)) stop('brand', `Idea ${letter} has no ${channel === 'email' ? 'email' : 'WhatsApp message'}.`);
  }
  const [first, second] = concepts;
  if (first?.idea && second?.idea && alike(first.idea, second.idea)) stop('brand', 'The two ideas say nearly the same. A test needs two different ones.');
  for (const piece of pieces) {
    if (!isChannel(piece.channel)) continue;
    const label = `${piece.concept ? `Idea ${piece.concept}, ` : ''}${piece.channel === 'whatsapp' ? 'WhatsApp' : piece.channel.replace('_', ' ')}`;
    if (piece.concept && MESSAGES.some((channel) => channel === piece.channel)) {
      if (!piece.day) stop('customer', `${label}: choose the day it goes out.`);
      else if (plan.startDate && plan.endDate && (piece.day < plan.startDate || piece.day > plan.endDate)) stop('customer', `${label}: ${piece.day} is outside the campaign.`);
    }
    if (!Object.values(piece.parts).some(Boolean)) { stop('brand', `${label}: not written yet.`); continue; }
    // Here a figure without a source stops the campaign: nobody signs off a number that came from nowhere.
    for (const check of checksOf(piece.channel, piece.parts, { avoid: guide.avoid, sources, names })) stop('brand', `${label}: ${check.text}`);
  }
  for (const text of clashes(datedOf(campaign), (await calendarOf(project.id)).filter(({ sample }) => sample === (head.dataMode === 'sample')))) issues.customer.push({ blocks: false, text });
  return { offer, audience, issues, blocked: Object.values(issues).flat().some(({ blocks }) => blocks) };
}
export type Checked = Awaited<ReturnType<typeof checkCampaign>>;

const wordsOf = (text: string) => new Set(text.toLowerCase().match(/\p{L}{4,}/gu) ?? []);
/** Two ideas that share most of their words are one idea. */
export function alike(a: string, b: string) {
  const [one, two] = [wordsOf(a), wordsOf(b)];
  const shared = [...one].filter((word) => two.has(word)).length;
  return shared / Math.max(1, Math.min(one.size, two.size)) > 0.7;
}

/** What the copy may say about the offer. */
export function offerFacts({ head, settings }: Campaign): string[] {
  if (!head) return [];
  const { pays } = unitContribution(costsOf(head.product, settings.rules), head.brief.discountPct);
  return [`Product: ${head.product.name}`, `Price ${rupees(head.product.price)}`, ...head.brief.discountPct ? [`${head.brief.discountPct}% off, so the customer pays ${rupees(pays)}`] : ['No discount'],];
}

const datedOf = ({ plan, head, pieces }: Campaign) => ({ planId: plan.id, name: plan.name, article: head?.brief.article ?? '', segmentId: head?.brief.audience.segmentId ?? null, startDate: plan.startDate, endDate: plan.endDate,
  days: messageDays(pieces) });
const messageDays = (pieces: { channel: string; concept: string | null; day: string | null }[]) => [...new Map(pieces.flatMap(({ channel, concept, day }) => concept && day && MESSAGES.some((message) => message === channel) ? [[`${channel}|${day}`, { channel, day }] as const] : [])).values()];

/** Every campaign of a brand that is still going ahead, with its dates and messages. */
export async function calendarOf(projectId: number, finished = false) {
  const db = await getDb();
  const rows = await db.select({ plan: campaignPlans, head: marketingCampaigns }).from(campaignPlans).leftJoin(marketingCampaigns, eq(marketingCampaigns.planId, campaignPlans.id)).where(eq(campaignPlans.projectId, projectId)).orderBy(asc(campaignPlans.startDate));
  const live = rows.filter(({ head }) => !head || (head.status !== 'cancelled' && (finished || head.status !== 'completed')));
  const pieces = live.length ? await db.select({ planId: campaignContent.planId, channel: campaignContent.channel, concept: campaignContent.concept, day: campaignContent.day }).from(campaignContent).where(inArray(campaignContent.planId, live.map(({ plan }) => plan.id))) : [];
  return live.map(({ plan, head }) => ({ planId: plan.id, name: plan.name, article: head?.brief.article ?? '', segmentId: head?.brief.audience.segmentId ?? null, startDate: plan.startDate, endDate: plan.endDate, sample: head?.dataMode === 'sample', finished: head?.status === 'completed',
    days: messageDays(pieces.filter(({ planId }) => planId === plan.id)), pieces: pieces.filter(({ planId, day }) => planId === plan.id && day) })).map((entry) => ({ ...entry, article: entry.article || `none-${entry.planId}` }));
}

/** The sales read for a campaign, judged against similar products. Null until someone reads them, or when its dates have changed since. */
export async function effectFor({ plan, head, project }: Pick<Campaign, 'plan' | 'head' | 'project'>, now = new Date()): Promise<{ effect: Effect; read: SalesRead } | null> {
  const read = await getMeta<SalesRead>(effectKey(plan.id));
  if (!head || !read || !plan.startDate || !plan.endDate || read.spans.during.start !== plan.startDate || read.spans.during.end > plan.endDate) return null;
  const { before, during, after } = read.spans;
  const last = (after ?? during).end;
  const [{ products }, others] = await Promise.all([productsFor(project.id, 'live', now), (await getDb()).select({ product: marketingCampaigns.product }).from(marketingCampaigns).innerJoin(campaignPlans, eq(campaignPlans.id, marketingCampaigns.planId))
    .where(and(eq(campaignPlans.projectId, project.id), ne(campaignPlans.id, plan.id), eq(marketingCampaigns.dataMode, 'live'), ne(marketingCampaigns.status, 'cancelled'), lte(campaignPlans.startDate, last), gte(campaignPlans.endDate, before.start)))]);
  const current = products.find((product) => holds(product, head.brief.article));
  // A size that has sold out since leaves the stock list, but its sales count.
  const articles = [...new Set([head.brief.article, ...head.product.versions?.articles ?? [], ...current?.versions?.articles ?? []])];
  const days = Math.round((Date.parse(during.end) - Date.parse(during.start)) / 86_400_000) + 1;
  return { read, effect: effectOf({ product: { ...head.product, articles }, products, sales: read.sales, busy: others.map(({ product }) => product.name), peaks: read.peaks, days, hasAfter: after !== null }) };
}

/** The figures behind a version, each with its source, time and calculation. */
export function evidenceOf(checked: Checked, head: Started['head'], currency = 'INR'): Evidence[] {
  const simulated = head.dataMode === 'sample';
  const source = simulated ? 'Made-up sample data' : 'Sales & Stock (SSA)';
  const list: Omit<Evidence, 'id' | 'simulated'>[] = [];
  const { offer, audience } = checked;
  const asOf = offer?.product.asOf ?? head.product.asOf;
  const add = (text: string, window: string, from = source) => list.push({ text, source: from, window, asOf });
  if (offer) {
    if (offer.available !== null) add(`${offer.available.toLocaleString('en-IN')} units of ${offer.product.name} can be promised`, 'Now');
    if (offer.cover !== null) add(`That is ${offer.cover.toFixed(1)} weeks of sales at ${offer.product.weekly!.toLocaleString('en-IN')} units a week`, 'Last 4 weeks');
    if (offer.excess) add(`${offer.excess.toLocaleString('en-IN')} units more than needed`, 'Last 4 weeks');
    add(`Price ${rupees(offer.product.price, currency)}; at ${head.brief.discountPct}% off the customer pays ${rupees(offer.unit.pays, currency)}`, 'Now');
    if (offer.unit.contribution !== null) add(`Each unit leaves ${rupees(offer.unit.contribution, currency)} after tax, goods, delivery and payment (${offer.unit.marginPct!.toFixed(1)}%)`, 'Now');
    if (offer.product.talk) add(`${offer.product.talk.now} mentions of the product${offer.product.talk.before === null ? '' : `, ${offer.product.talk.before} in the 28 days before`}`, 'Last 28 days', simulated ? source : 'Collected posts and articles');
  }
  if (audience) add(`${audience.eligible.toLocaleString('en-IN')} of ${audience.total.toLocaleString('en-IN')} people may get it; ${audience.holdout.toLocaleString('en-IN')} are held back`, 'Now');
  return list.map((entry, i) => ({ id: `E${i + 1}`, simulated, ...entry }));
}

async function saveVersion(tx: Tx, actor: Actor, around: Campaign, checked: Checked, requestId?: string) {
  const planId = around.plan.id;
  const campaign = started(await lock(tx, around, planId));
  const version = campaign.head.version + 1;
  const material = materialOf({ plan: campaign.plan, brief: campaign.head.brief, product: campaign.head.product, pieces: campaign.pieces, concepts: campaign.concepts });
  await tx.insert(marketingVersions).values({ planId, version, snapshot: { ...material, productFacts: campaign.head.product, rules: campaign.settings.rules, audience: checked.audience }, evidence: evidenceOf(checked, campaign.head), calcVersion: CALC_VERSION,
    fingerprint: campaign.fingerprint, requestId: requestId ?? null, via: actor.via, createdBy: actor.userId });
  await tx.update(marketingCampaigns).set({ version, updatedAt: new Date() }).where(eq(marketingCampaigns.planId, planId));
  return { version, fingerprint: campaign.fingerprint };
}

/** Editing is possible until something has gone out. */
function editable({ status }: Campaign) {
  if (['running', 'completed', 'cancelled', 'paused', 'failed'].includes(status)) refuse(`This campaign is ${STATUSES[status].toLowerCase()}, so it can no longer be changed.`);
}

export type BriefInput = Omit<Brief, 'currency'> & { startDate: string | null; endDate: string | null };
/** Save the product, offer, audience and dates as a new version. Refused when someone else saved one meanwhile. */
export async function saveBrief(actor: Actor, planId: number, expectedVersion: number, { startDate, endDate, ...input }: BriefInput, now = new Date(), given?: Product[]) {
  need(actor, 'creator');
  const before = await openCampaign(actor, planId) ?? refuse('Campaign not found.');
  if (!before.settings.enabled) refuse('The marketing workspace is switched off for this brand.');
  const dataMode = before.head?.dataMode ?? before.settings.dataMode;
  const products = given ?? (await productsFor(actor.projectId, dataMode, now)).products;
  const product = products.find((entry) => holds(entry, input.article)) ?? refuse('Choose a product from the list.');
  const brief: Brief = { ...input, article: product.article, currency: 'INR' };
  // Checked before the transaction starts, on the campaign as it is about to be.
  const checked = await checkCampaign({ ...before, plan: { ...before.plan, startDate, endDate }, head: { ...before.head ?? { planId, projectId: actor.projectId, status: 'draft', version: 0, submittedBy: null, submittedFingerprint: null, spent: null, updatedBy: null, updatedAt: now }, dataMode, brief, product }, fingerprint: before.fingerprint ?? 'new' }, now, products);
  return (await getDb()).transaction(async (tx) => {
    const campaign = await lock(tx, before, planId);
    editable(campaign);
    if ((campaign.head?.version ?? 0) !== expectedVersion) refuse(`Someone saved version ${campaign.head?.version ?? 0} meanwhile. Reload the page, check their changes, then save yours.`);
    const set = { brief, product, status: 'draft' as const, submittedFingerprint: null, submittedBy: null, updatedBy: actor.userId, updatedAt: new Date() };
    await tx.insert(marketingCampaigns).values({ planId, projectId: actor.projectId, dataMode, ...set }).onConflictDoUpdate({ target: marketingCampaigns.planId, set });
    await tx.update(campaignPlans).set({ startDate, endDate, updatedAt: new Date() }).where(eq(campaignPlans.id, planId));
    await tx.update(marketingJobs).set({ state: 'cancelled', note: 'The campaign was changed.', updatedAt: new Date() }).where(and(eq(marketingJobs.planId, planId), eq(marketingJobs.state, 'planned')));
    await tx.insert(marketingConcepts).values([{ planId, letter: 'A' as const }, { planId, letter: 'B' as const }]).onConflictDoNothing();
    const { version } = await saveVersion(tx, actor, before, checked);
    await audit(actor, planId, 'brief saved', `Version ${version}: ${product.name}, ${brief.discountPct}% off`, tx);
    return version;
  });
}

export type ConceptInput = { letter: 'A' | 'B'; name: string; idea: string; imageBrief: string; videoBrief: string; assets?: { ref: string; until: string | null }[]; byAi?: boolean };
export async function saveConcepts(actor: Actor, planId: number, concepts: ConceptInput[]) {
  need(actor, 'creator');
  const before = started(await openCampaign(actor, planId));
  await (await getDb()).transaction(async (tx) => {
    const campaign = await lock(tx, before, planId);
    editable(campaign);
    for (const { letter, ...values } of concepts) await tx.update(marketingConcepts).set({ ...values, updatedBy: actor.userId, updatedAt: new Date() }).where(and(eq(marketingConcepts.planId, planId), eq(marketingConcepts.letter, letter)));
    await audit(actor, planId, 'ideas saved', concepts.map(({ letter, name }) => `${letter}: ${name}`).join('; '), tx);
  });
}

/** Add an empty piece for each channel an idea does not have yet. */
export async function addIdeaPieces(actor: Actor, planId: number) {
  need(actor, 'creator');
  const before = started(await openCampaign(actor, planId));
  return (await getDb()).transaction(async (tx) => {
    const campaign = await lock(tx, before, planId);
    editable(campaign);
    const missing = (['A', 'B'] as const).flatMap((concept) => STUDIO.filter((channel) => !campaign.pieces.some((piece) => piece.concept === concept && piece.channel === channel)).map((channel) => ({ planId, concept, channel, day: campaign.plan.startDate, updatedBy: actor.userId, updatedAt: new Date() })));
    if (missing.length) await tx.insert(campaignContent).values(missing);
    return missing.length;
  });
}

export async function submit(actor: Actor, planId: number, now = new Date()) {
  need(actor, 'creator');
  const before = started(await openCampaign(actor, planId));
  const checked = await checkCampaign(before, now);
  const wrong = Object.values(checked.issues).flat().filter(({ blocks }) => blocks);
  if (wrong.length) refuse(`Not ready: ${wrong.slice(0, 4).map(({ text }) => text).join(' ')}${wrong.length > 4 ? ` And ${wrong.length - 4} more.` : ''}`);
  return (await getDb()).transaction(async (tx) => {
    const campaign = await lock(tx, before, planId);
    if (campaign.fingerprint !== before.fingerprint) refuse('Someone changed the campaign meanwhile. Read it again, then submit.');
    if (campaign.status === 'rejected') refuse('It was sent back. Change what the reviewer asked for, then submit it again.');
    if (!mayMove(campaign.status, 'in_review')) refuse(`This campaign is ${STATUSES[campaign.status].toLowerCase()}.`);
    const { version, fingerprint } = await saveVersion(tx, actor, before, checked);
    await tx.update(marketingJobs).set({ state: 'cancelled', note: 'The campaign was changed.', updatedAt: new Date() }).where(and(eq(marketingJobs.planId, planId), eq(marketingJobs.state, 'planned')));
    await tx.update(marketingCampaigns).set({ status: 'in_review', submittedBy: actor.userId, submittedFingerprint: fingerprint, updatedAt: new Date() }).where(eq(marketingCampaigns.planId, planId));
    await audit(actor, planId, 'submitted', `Version ${version}`, tx);
    return version;
  });
}

/** The latest decision of each kind for exactly this content. */
export const decisionsOf = ({ approvals, fingerprint, head }: Campaign) => new Map(approvals.filter((entry) => entry.fingerprint === fingerprint && entry.version === head?.version).map((entry) => [entry.kind, entry]));

export async function decide(actor: Actor, planId: number, { kind, approved, reason, fingerprint }: { kind: ReviewKind; approved: boolean; reason: string; fingerprint: string }, now = new Date(), products?: Product[]) {
  need(actor, REVIEWS[kind].by);
  if (!approved && !reason) refuse('Say what has to change.');
  const before = started(await openCampaign(actor, planId));
  const checked = approved ? await checkCampaign(before, now, products) : null;
  return (await getDb()).transaction(async (tx) => {
    const campaign = started(await lock(tx, before, planId));
    if (campaign.fingerprint !== fingerprint) refuse('The campaign changed after you opened it. Read it again, then decide.');
    if (campaign.status !== 'in_review') refuse(`This campaign is ${STATUSES[campaign.status].toLowerCase()}, not in review.`);
    if (authorsOf(campaign).has(actor.userId)) refuse('You worked on this campaign, so someone else has to sign it off.');
    const wrong = checked?.issues[kind].filter(({ blocks }) => blocks) ?? [];
    if (wrong.length) refuse(`Something changed since it was submitted: ${wrong.map(({ text }) => text).join(' ')}`);
    await tx.insert(marketingApprovals).values({ planId, version: campaign.head.version, fingerprint, kind, approved, reason, userId: actor.userId });
    const given = decisionsOf(campaign);
    const all = approved && (Object.keys(REVIEWS) as ReviewKind[]).every((entry) => entry === kind || given.get(entry)?.approved);
    if (!approved || all) await tx.update(marketingCampaigns).set({ status: approved ? 'approved' : 'rejected', updatedAt: new Date() }).where(eq(marketingCampaigns.planId, planId));
    await audit(actor, planId, approved ? `${REVIEWS[kind].label.toLowerCase()} approved` : `${REVIEWS[kind].label.toLowerCase()} sent back`, reason, tx);
    return approved ? all ? 'approved' as const : 'one' as const : 'rejected' as const;
  });
}

/** Write down every batch that has to go out. Pressing it twice, or in two windows, writes each batch once. */
export async function schedule(actor: Actor, planId: number, now = new Date(), products?: Product[]) {
  need(actor, 'crm');
  const first = started(await openCampaign(actor, planId));
  if (first.head.dataMode === 'live') refuse('Sending to real customers is not connected. Take the approved campaign to the CDP yourself.');
  const checked = await checkCampaign(first, now, products);
  if (checked.blocked) refuse(`Not scheduled: ${Object.values(checked.issues).flat().filter(({ blocks }) => blocks)[0].text}`);
  return (await getDb()).transaction(async (tx) => {
    const campaign = started(await lock(tx, first, planId));
    if (campaign.status !== 'approved') refuse(campaign.status === 'scheduled' ? 'It is already scheduled.' : 'All four sign-offs are needed first.');
    const { a, b } = checked.audience!;
    const jobs = campaign.pieces.flatMap((piece) => piece.concept && piece.day && MESSAGES.some((channel) => channel === piece.channel)
      ? Array.from({ length: Math.ceil((piece.concept === 'A' ? a : b) / BATCH) }, (_, batch) => ({ planId, version: campaign.head.version, channel: piece.channel, day: piece.day!, variant: piece.concept as 'A' | 'B', batch, recipients: Math.min(BATCH, (piece.concept === 'A' ? a : b) - batch * BATCH), updatedAt: new Date() })) : []);
    const written = await tx.insert(marketingJobs).values(jobs).onConflictDoNothing().returning({ id: marketingJobs.id });
    await tx.update(marketingCampaigns).set({ status: 'scheduled', updatedAt: new Date() }).where(eq(marketingCampaigns.planId, planId));
    await audit(actor, planId, 'scheduled', `${written.length} batches`, tx);
    return written.length;
  });
}

export type Answer = { state: 'sent' | 'failed' | 'unknown'; failed: number; ref: string | null; note?: string };
/** Hands one batch over. The only provider here is a made-up one: this file has no way to reach a real person. */
export type Provider = (job: { key: string; people: string[] }) => Promise<Answer>;
export const PROBLEMS = { none: 'All goes well', part: 'Some addresses fail', silent: 'The provider does not answer', down: 'The provider is down' } as const;
export type Problem = keyof typeof PROBLEMS;
export const simulated = (problem: Problem): Provider => async ({ key, people }) => problem === 'silent' ? { state: 'unknown', failed: 0, ref: null, note: 'No answer. It may have gone out.' }
  : problem === 'down' ? { state: 'failed', failed: 0, ref: null, note: 'Refused before anything went out.' } : { state: 'sent', failed: problem === 'part' ? Math.floor(people.length / 20) : 0, ref: `sim-${key}` };

/** Send the next day's batches. Each is claimed first, so two runs at once cannot send the same batch. */
export async function dispatch(actor: Actor, planId: number, provider: Provider, now = new Date(), products?: Product[]) {
  need(actor, 'crm');
  const db = await getDb();
  const campaign = started(await openCampaign(actor, planId));
  const { settings, status, head } = campaign;
  if (head.dataMode !== 'sample') refuse('Sending to real customers is not connected.');
  if (settings.allPaused || settings.paused) refuse(`Sending is paused for ${settings.allPaused ? 'every brand' : 'this brand'}.`);
  if (status === 'draft') refuse('The campaign changed after it was approved, so nothing goes out. Submit it again.');
  if (status !== 'scheduled' && status !== 'running') refuse(`This campaign is ${STATUSES[status].toLowerCase()}.`);
  const checked = await checkCampaign(campaign, now, products);
  if (campaign.fingerprint !== head.submittedFingerprint) refuse('The campaign changed after it was approved, so nothing goes out.');
  const wrong = [...checked.issues.stock, ...checked.issues.brand, ...checked.issues.customer].find(({ blocks }) => blocks);
  if (wrong) refuse(`Nothing was sent: ${wrong.text}`);
  // A batch left half-way by a crash may have gone out. Nobody but a person can tell.
  await db.update(marketingJobs).set({ state: 'unknown', note: 'It stopped half-way. It may have gone out.', updatedAt: now }).where(and(eq(marketingJobs.planId, planId), eq(marketingJobs.state, 'sending'), lt(marketingJobs.updatedAt, new Date(now.getTime() - LOST_AFTER))));
  const planned = await db.select().from(marketingJobs).where(and(eq(marketingJobs.planId, planId), eq(marketingJobs.version, head.version), eq(marketingJobs.state, 'planned'))).orderBy(asc(marketingJobs.day), asc(marketingJobs.id));
  if (!planned.length) refuse('Nothing is waiting to go out.');
  if (status === 'scheduled') await db.update(marketingCampaigns).set({ status: 'running', updatedAt: now }).where(and(eq(marketingCampaigns.planId, planId), eq(marketingCampaigns.status, 'scheduled')));
  const { groups } = sampleSegment(campaign.project.id, planId, head.brief.audience);
  // The groups stay as they were drawn; whoever opted out since is taken off the batch just before it goes.
  const gone = new Set((await db.select({ id: marketingEvents.externalId }).from(marketingEvents).where(and(eq(marketingEvents.projectId, campaign.project.id), eq(marketingEvents.kind, 'optout')))).map(({ id }) => id));
  const people = { A: [] as string[], B: [] as string[] };
  for (const [id, group] of groups) if (group !== 'holdout') people[group].push(id);
  const done = { sent: 0, people: 0, skipped: 0, failed: 0, unknown: 0 };
  for (const job of planned.filter(({ day }) => day === planned[0].day)) {
    const [claimed] = await db.update(marketingJobs).set({ state: 'sending', tries: sql`${marketingJobs.tries} + 1`, updatedAt: now }).where(and(eq(marketingJobs.id, job.id), eq(marketingJobs.state, 'planned'),
      sql`EXISTS (SELECT 1 FROM marketing_campaigns c WHERE c.plan_id = ${planId} AND c.status = 'running')`)).returning({ id: marketingJobs.id });
    if (!claimed) continue;
    const batch = people[job.variant].slice(job.batch * BATCH, (job.batch + 1) * BATCH);
    const allowed = batch.filter((id) => !gone.has(id));
    const key = `${planId}-${job.version}-${job.channel}-${job.day}-${job.variant}-${job.batch}`;
    const answer = await provider({ key, people: allowed }).catch((): Answer => ({ state: 'unknown', failed: 0, ref: null, note: 'The connection broke. It may have gone out.' }));
    const sent = answer.state === 'sent' ? allowed.length - answer.failed : 0;
    await db.update(marketingJobs).set({ state: answer.state, sent, failed: answer.failed, skipped: batch.length - allowed.length, providerRef: answer.ref, note: answer.note ?? null, updatedAt: new Date() }).where(eq(marketingJobs.id, job.id));
    if (answer.state === 'sent') { done.sent++; done.people += sent; done.skipped += batch.length - allowed.length; } else if (answer.state === 'failed') done.failed++; else done.unknown++;
    // Do not hammer a provider that is in trouble: the rest waits.
    if (answer.state !== 'sent') break;
  }
  if (done.failed) await db.update(marketingCampaigns).set({ status: 'failed', updatedAt: new Date() }).where(and(eq(marketingCampaigns.planId, planId), eq(marketingCampaigns.status, 'running')));
  await audit(actor, planId, 'sent (simulated)', `${done.sent} batches, ${done.people} people, ${done.skipped} left out after opting out, ${done.failed} failed, ${done.unknown} without an answer`);
  return done;
}

/** A person says what happened to a batch nobody could check. Only then may it go out again, under the same key. */
export async function settleJob(actor: Actor, planId: number, jobId: number, wentOut: boolean) {
  need(actor, 'crm');
  started(await openCampaign(actor, planId));
  const [job] = await (await getDb()).update(marketingJobs).set(wentOut ? { state: 'sent', sent: sql`${marketingJobs.recipients}`, note: 'Confirmed by a person.', updatedAt: new Date() } : { state: 'planned', note: null, updatedAt: new Date() })
    .where(and(eq(marketingJobs.id, jobId), eq(marketingJobs.planId, planId), wentOut ? eq(marketingJobs.state, 'unknown') : inArray(marketingJobs.state, ['unknown', 'failed']))).returning();
  if (!job) refuse('This batch was already settled.');
  await audit(actor, planId, 'batch settled', `${job.channel} ${job.variant}${job.batch + 1}: ${wentOut ? 'went out' : 'did not go out'}`);
}

/** Pause, go on, or stop for good. */
export async function move(actor: Actor, planId: number, to: 'paused' | 'running' | 'cancelled') {
  need(actor, 'crm');
  const before = started(await openCampaign(actor, planId));
  await (await getDb()).transaction(async (tx) => {
    const { head, status } = started(await lock(tx, before, planId));
    const target: Status = to === 'running' && head.status === 'paused' ? (await tx.select({ id: marketingJobs.id }).from(marketingJobs).where(and(eq(marketingJobs.planId, planId), sql`${marketingJobs.tries} > 0`)).limit(1)).length ? 'running' : 'scheduled' : to;
    if (!mayMove(status, target)) refuse(`This campaign is ${STATUSES[status].toLowerCase()}.`);
    await tx.update(marketingCampaigns).set({ status: target, updatedAt: new Date() }).where(eq(marketingCampaigns.planId, planId));
    if (to === 'cancelled') await tx.update(marketingJobs).set({ state: 'cancelled', updatedAt: new Date() }).where(and(eq(marketingJobs.planId, planId), eq(marketingJobs.state, 'planned')));
    await audit(actor, planId, STATUSES[target].toLowerCase(), '', tx);
  });
}

type Incoming = Omit<typeof marketingEvents.$inferInsert, 'id' | 'projectId' | 'planId'>;
/** Take in orders, postings, refunds and opt-outs. The same one received again changes nothing. */
export async function takeIn(projectId: number, planId: number, events: Incoming[]) {
  const db = await getDb();
  let fresh = 0;
  for (let i = 0; i < events.length; i += 500) fresh += (await db.insert(marketingEvents).values(events.slice(i, i + 500).map((event) => ({ ...event, projectId, planId }))).onConflictDoNothing().returning({ id: marketingEvents.id })).length;
  return fresh;
}

/** Made-up people who opt out after the campaign was approved. */
export async function sampleOptOuts(actor: Actor, planId: number, count = 25) {
  need(actor, 'crm');
  const { head } = started(await openCampaign(actor, planId));
  if (head.dataMode !== 'sample') refuse('Only for made-up data.');
  const { groups } = sampleSegment(actor.projectId, planId, head.brief.audience);
  return takeIn(actor.projectId, planId, [...groups].filter(([, group]) => group !== 'holdout').slice(0, count).map(([externalId]) => ({ source: 'sample', externalId, kind: 'optout' as const })));
}

/** The rules as they were signed off. A cost changed later must not rewrite an old result. */
async function signedRules({ plan, settings }: Campaign) {
  const [version] = await versionsOf(plan.id, 1);
  return (version?.snapshot.rules as typeof settings.rules | undefined) ?? settings.rules;
}

/** End a campaign whose batches are all done. A sample campaign then gets made-up orders. */
export async function finish(actor: Actor, planId: number) {
  need(actor, 'crm');
  const campaign = started(await openCampaign(actor, planId));
  const db = await getDb();
  const jobs = await db.select().from(marketingJobs).where(and(eq(marketingJobs.planId, planId), eq(marketingJobs.version, campaign.head.version)));
  if (campaign.status !== 'running') refuse(`This campaign is ${STATUSES[campaign.status].toLowerCase()}.`);
  if (jobs.some(({ state }) => state !== 'sent')) refuse('Some batches are not done. Send or settle them first.');
  if (campaign.head.dataMode === 'sample') {
    const { groups } = sampleSegment(campaign.project.id, planId, campaign.head.brief.audience);
    const net = unitContribution(costsOf(campaign.head.product, await signedRules(campaign)), campaign.head.brief.discountPct).net ?? 0;
    const members = (wanted: (group: string) => boolean) => [...groups.values()].filter(wanted);
    const [treated, held] = [members((group) => group !== 'holdout'), members((group) => group === 'holdout')];
    const orders = [...treated.slice(0, sampleBuyers(treated.length, 'treatment')), ...held.slice(0, sampleBuyers(held.length, 'holdout'))].map((grp, i): Incoming => ({ source: 'sample shop', externalId: `order-${planId}-${i}`, kind: 'order', orderRef: `#S${planId}-${i}`, grp, net, units: 1 }));
    // Each sale also arrives from the sales system, as it would in real life. It must still count once.
    await takeIn(campaign.project.id, planId, [...orders, ...orders.map((order, i): Incoming => ({ ...order, source: 'sample sales system', externalId: `posting-${planId}-${i}`, kind: 'posting' }))]);
  }
  await db.update(marketingCampaigns).set({ status: 'completed', updatedAt: new Date() }).where(and(eq(marketingCampaigns.planId, planId), eq(marketingCampaigns.status, 'running')));
  await audit(actor, planId, 'completed');
}

export async function saveSpent(actor: Actor, planId: number, spent: number | null) {
  need(actor, 'budget');
  started(await openCampaign(actor, planId));
  await (await getDb()).update(marketingCampaigns).set({ spent, updatedAt: new Date() }).where(eq(marketingCampaigns.planId, planId));
  await audit(actor, planId, 'cost entered', spent === null ? 'cleared' : rupees(spent));
}

/** What the campaign added against the people held back, after refunds and its cost. */
export async function resultsOf(campaign: Campaign, today: string) {
  const { head, plan, project } = started(campaign);
  if (head.dataMode !== 'sample') return null;
  const rules = await signedRules(campaign);
  const events = await (await getDb()).select().from(marketingEvents).where(eq(marketingEvents.planId, plan.id));
  const sales = events.filter(({ kind }) => kind !== 'optout');
  if (!sales.length) return null;
  const audience = countsOf(sampleSegment(project.id, plan.id, head.brief.audience));
  const orderGroup = new Map(sales.filter(({ grp }) => grp).map(({ orderRef, grp }) => [orderRef, grp!]));
  const records = sales.map((event): SaleRecord => ({ source: event.source, id: event.externalId, order: event.orderRef ?? event.externalId, kind: event.kind as SaleRecord['kind'], net: event.net, units: event.units, restocked: event.restocked }));
  const costs = costsOf(head.product, rules);
  const all = reconcile(records);
  const arm = (wanted: (group: string) => boolean, assigned: number) => { const mine = all.sales.filter(({ order }) => wanted(orderGroup.get(order) ?? '')); return { assigned, buyers: mine.length, contribution: contributionOf(mine, costs) }; };
  const [treatment, holdout] = [arm((group) => group === 'A' || group === 'B', audience.a + audience.b), arm((group) => group === 'holdout', audience.holdout)];
  const cost = head.spent ?? head.brief.budget;
  const settled = plan.endDate ? new Date(Date.parse(plan.endDate) + rules.returnDays * 86_400_000).toISOString().slice(0, 10) : null;
  return { treatment, holdout, ideas: { A: arm((group) => group === 'A', audience.a), B: arm((group) => group === 'B', audience.b) }, cost, costIsPlan: head.spent === null, result: incremental(treatment, holdout, cost),
    orders: all.sales.length, received: sales.length, refunds: all.refunds, unmatched: all.unmatched.length, settled, provisional: !settled || today <= settled, calc: CALC_VERSION };
}

export async function jobsOf(planId: number) {
  return (await getDb()).select().from(marketingJobs).where(eq(marketingJobs.planId, planId)).orderBy(asc(marketingJobs.day), asc(marketingJobs.channel), asc(marketingJobs.variant), asc(marketingJobs.batch));
}
export async function versionsOf(planId: number, limit = 20) {
  return (await getDb()).select().from(marketingVersions).where(eq(marketingVersions.planId, planId)).orderBy(desc(marketingVersions.version)).limit(limit);
}

/**
 * Save copy written elsewhere, such as in ChatGPT, as a draft. It can only write words: it approves, sends and spends nothing.
 * The same request sent twice is saved once.
 */
export async function saveDraft(actor: Actor, planId: number, { expectedVersion, evidenceIds, copy, assetRefs, requestId }: { expectedVersion: number; evidenceIds: string[]; copy: { concept: 'A' | 'B'; channel: string; parts: Record<string, string> }[]; assetRefs: { concept: 'A' | 'B'; ref: string }[]; requestId: string }) {
  need(actor, 'creator');
  const db = await getDb();
  const seen = async () => (await db.select({ version: marketingVersions.version }).from(marketingVersions).where(and(eq(marketingVersions.planId, planId), eq(marketingVersions.requestId, requestId))))[0];
  const first = started(await openCampaign(actor, planId));
  if (!first.settings.enabled) refuse('The marketing workspace is switched off for this brand.');
  const earlier = await seen();
  if (earlier) return { version: earlier.version, repeated: true };
  const [latest] = await versionsOf(planId, 1);
  const missing = evidenceIds.filter((id) => !latest?.evidence.some((entry) => entry.id === id));
  if (!evidenceIds.length || missing.length) refuse(missing.length ? `Unknown evidence: ${missing.join(', ')}. Read the campaign facts again.` : 'Name the evidence the copy rests on.');
  const wrong = copy.flatMap(({ channel, parts }) => !isChannel(channel) ? [`Unknown channel “${channel.slice(0, 40)}”.`] : checksOf(channel, parts, { avoid: first.guide.avoid, sources: [...sourcesOf(first.plan, first.guide), ...offerFacts(first)], names: [brandName(first.project.name), first.head.product.name] }).map(({ text }) => `${channel}: ${text}`));
  if (!copy.length || wrong.length) refuse(copy.length ? wrong.join(' ') : 'There is no copy to save.');
  const checked = await checkCampaign(first);
  return db.transaction(async (tx) => {
    const campaign = started(await lock(tx, first, planId));
    editable(campaign);
    if (campaign.head.version !== expectedVersion) refuse(`The campaign is at version ${campaign.head.version}, not ${expectedVersion}. Read the facts again before saving.`);
    for (const { concept, channel, parts } of copy) {
      const clean = Object.fromEntries(Object.entries(parts).map(([key, value]) => [key, value.trim()]));
      const piece = campaign.pieces.find((entry) => entry.concept === concept && entry.channel === channel);
      const set = { parts: clean, byAi: true, approvedAt: null, approvedBy: null, updatedBy: actor.userId, updatedAt: new Date() };
      if (piece) await tx.update(campaignContent).set(set).where(eq(campaignContent.id, piece.id));
      else await tx.insert(campaignContent).values({ planId, channel, concept, day: campaign.plan.startDate, ...set });
    }
    for (const letter of ['A', 'B'] as const) {
      const added = assetRefs.filter(({ concept }) => concept === letter).map(({ ref }) => ({ ref, until: null }));
      const have = campaign.concepts.find((entry) => entry.letter === letter)?.assets ?? [];
      const fresh = added.filter(({ ref }) => !have.some((entry) => entry.ref === ref));
      if (fresh.length) await tx.update(marketingConcepts).set({ assets: [...have, ...fresh], updatedBy: actor.userId, updatedAt: new Date() }).where(and(eq(marketingConcepts.planId, planId), eq(marketingConcepts.letter, letter)));
    }
    const { version } = await saveVersion(tx, actor, first, checked, requestId);
    await audit(actor, planId, 'draft saved', `Version ${version}, on ${evidenceIds.join(', ')}`, tx);
    return { version, repeated: false };
  });
}
