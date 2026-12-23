'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { guideOf } from '@/lib/brand-guide';
import { brandName } from '@/lib/brand-name';
import { resultDays, validDay } from '@/lib/campaign-planner';
import { sourcesOf } from '@/lib/campaign-content';
import { callClaudeDetailed, MODELS } from '@/lib/claude';
import { getProjects } from '@/lib/data';
import { getDb, setMeta } from '@/lib/db';
import { intelligenceScope } from '@/lib/intelligence-scope';
import { marketingMembers, users } from '@/lib/db/schema';
import { insertCampaign } from '@/lib/media-relations';
import { audit, pauseAll, saveSettings, workspaceOf } from '@/lib/marketing/access';
import { addIdeaPieces, decide, dispatch, finish, MarketingError, move, offerFacts, openCampaign, PROBLEMS, sampleOptOuts, saveBrief, saveConcepts, saveSpent, schedule, settleJob, simulated, submit, type Problem } from '@/lib/marketing/campaigns';
import { IDEA_FIELDS, IDEA_WRITER, parseIdeas, type Idea } from '@/lib/marketing/ideas';
import { hideSmall, toMinor } from '@/lib/marketing/metrics';
import { effectKey } from '@/lib/marketing/effect';
import { holds } from '@/lib/marketing/products';
import { connectStock, disconnectStock, nameBrand, nameBrandAs, productsFor, readReach, readSales, readStock, segmentsOf, SourceError, stockAccess } from '@/lib/marketing/sources';
import { makeToken, removeToken } from '@/lib/marketing/tokens';
import { isCapability, isReview, REVIEWS } from '@/lib/marketing/workflow';
import { adminUser } from '@/lib/youtube/access';
import { eq } from 'drizzle-orm';

type Result = { ok: boolean; msg: string };
const read = (form: FormData, name: string, limit = 200) => String(form.get(name) ?? '').replaceAll('\r', '').trim().slice(0, limit);
/** A number of a form between two limits, null when the field is empty, or undefined when it is something else. */
function number(form: FormData, name: string, min: number, max: number) {
  const value = read(form, name, 20).replaceAll(',', '');
  if (!value) return null;
  const result = Number(value);
  return Number.isFinite(result) && result >= min && result <= max ? result : undefined;
}
type Work = NonNullable<Awaited<ReturnType<typeof workspaceOf>>>;
/** Run something in a brand's workspace. What a person can put right is shown to them; anything else stays an error. */
async function inBrand(form: FormData, run: (work: Work, planId: number) => Promise<string | Result>, { evenOff = false } = {}): Promise<Result> {
  const work = await workspaceOf(Number(form.get('projectId')));
  if (!work) return { ok: false, msg: 'You cannot open this brand.' };
  if (!evenOff && !work.settings.enabled) return { ok: false, msg: 'The marketing workspace is switched off for this brand.' };
  try {
    const result = await run(work, Number(form.get('id')));
    revalidatePath('/planner', 'layout');
    return typeof result === 'string' ? { ok: true, msg: result } : result;
  } catch (error) {
    if (error instanceof MarketingError || error instanceof SourceError) return { ok: false, msg: error.message };
    throw error;
  }
}
const no = (msg: string): Result => ({ ok: false, msg });
const adminsOnly = no('Only someone with the administrator role can change this.');

export async function startFromProduct(_previous: Result | null, form: FormData): Promise<Result> {
  let href = '';
  const result = await inBrand(form, async ({ actor, project, settings }) => {
    if (!actor.caps.has('creator')) return no('You need the creator role to start a campaign.');
    const article = read(form, 'article');
    const product = (await productsFor(project.id, settings.dataMode, new Date())).products.find((entry) => holds(entry, article));
    if (!product) return no('This product is no longer in the list. Reload the page.');
    const { planId } = await (await getDb()).transaction((tx) => insertCampaign(tx, { projectId: project.id, name: `${settings.dataMode === 'sample' ? 'SAMPLE: ' : ''}Sell more ${product.name}`.slice(0, 160), goal: 'sales', reason: read(form, 'reason', 600), createdBy: actor.userId }));
    const { skipBoughtDays, skipMessagedDays, holdoutPct } = settings.rules;
    await saveBrief(actor, planId, 0, { article, discountPct: 0, units: null, budget: 0, startDate: null, endDate: null, audience: { skipBoughtDays, skipMessagedDays, holdoutPct, segmentId: null, segmentName: null } });
    href = `/planner/${planId}/workspace?rs=1&brand=${project.id}`;
    return 'Started.';
  });
  if (href) redirect(href);
  return result;
}

export async function saveOffer(_previous: Result | null, form: FormData): Promise<Result> {
  return inBrand(form, async ({ actor, settings }, planId) => {
    const [startDate, endDate, budget] = [read(form, 'startDate', 10), read(form, 'endDate', 10), read(form, 'budget', 20)];
    const [discountPct, units, holdoutPct, skipBoughtDays, skipMessagedDays, version] = [number(form, 'discountPct', 0, 90), number(form, 'units', 1, 1e7), number(form, 'holdoutPct', 5, 50), number(form, 'skipBoughtDays', 0, 365), number(form, 'skipMessagedDays', 0, 90), number(form, 'version', 0, 1e6)];
    if (!validDay(startDate) || !validDay(endDate) || endDate < startDate) return no('Enter the first and last day. The last must be on or after the first.');
    if (discountPct === undefined || units === undefined) return no('The discount is 0 to 90%, and units must be a whole number.');
    if (holdoutPct == null) return no('Hold back 5% to 50% of the people, so the result can be measured.');
    if (skipBoughtDays == null || skipMessagedDays == null || version == null) return no('Fill in the days for people to leave out.');
    const amount = budget ? toMinor(budget) : 0;
    if (amount === null) return no('Enter the budget in rupees, such as 20,000.');
    let [segmentId, segmentName] = [read(form, 'segmentId', 100) || null, read(form, 'segmentName', 120) || null];
    const picked = read(form, 'segment', 100);
    if (picked) {
      const found = (await segmentsOf(actor.projectId)).own.find(({ id }) => id === picked);
      if (!found) return no('That segment is no longer in the CDP for this brand. Reload the page and choose again.');
      [segmentId, segmentName] = [found.id, found.name];
    } else if (segmentId && settings.dataMode === 'live' && (await segmentsOf(actor.projectId).catch(() => null))?.shared.some(({ id }) => id === segmentId)) return no('That segment holds customers of every brand. Limit it to this brand in the CDP first.');
    const next = await saveBrief(actor, planId, version, { article: read(form, 'article'), discountPct: Math.round(discountPct ?? 0), units: units === null ? null : Math.round(units), budget: amount, startDate, endDate,
      audience: { holdoutPct, skipBoughtDays: Math.round(skipBoughtDays), skipMessagedDays: Math.round(skipMessagedDays), segmentId, segmentName } });
    return `Saved as version ${next}.${settings.rules.taxPct === null && settings.dataMode === 'live' ? ' Add the tax rate in Setup to see the margin.' : ''}`;
  });
}

export async function countSegment(_previous: Result | null, form: FormData): Promise<Result> {
  return inBrand(form, async ({ project }, planId) => {
    const work = await workspaceOf(project.id);
    const segmentId = (await openCampaign(work!.actor, planId))?.head?.brief.audience.segmentId;
    if (!segmentId) return no('Save the segment first.');
    const { total, email, whatsapp } = await readReach(project.id, segmentId);
    return `${hideSmall(total)} people. Agreed to email: ${hideSmall(email.yes)}. Agreed to WhatsApp: ${hideSmall(whatsapp.yes)}. Nobody recorded consent for ${hideSmall(email.notAsked)} (email) and ${hideSmall(whatsapp.notAsked)} (WhatsApp): they count as no.`;
  });
}

export async function writeIdeas(_previous: Result | null, form: FormData): Promise<Result> {
  return inBrand(form, async ({ actor, project }, planId) => {
    if (!actor.caps.has('creator')) return no('You need the creator role.');
    const campaign = await openCampaign(actor, planId);
    if (!campaign?.head) return no('Save the product and offer first.');
    const guide = await guideOf(project);
    const { plan } = campaign;
    const facts = offerFacts(campaign);
    // Costs, margins, budget and counts of people stay here.
    const { text, failure } = await callClaudeDetailed(MODELS.sonnet, 'campaign_ideas', IDEA_WRITER, JSON.stringify({ brand: brandName(project.name), brandGuide: guide, goal: plan.goal, why: plan.reason, audience: plan.audience, message: plan.message, dates: `${plan.startDate} to ${plan.endDate}`, facts: [...facts, ...plan.proof.map((proof) => proof.text)] }), 2500, true);
    if (!text) return no(`${failure?.message ?? 'The AI did not answer.'} You can write both ideas yourself.`);
    const ideas = parseIdeas(text, [...facts, ...sourcesOf(plan, guide), brandName(project.name)]);
    if (typeof ideas === 'string') return no(ideas);
    await saveConcepts(actor, planId, (['A', 'B'] as const).map((letter) => ({ letter, ...ideas[letter], byAi: true })));
    await addIdeaPieces(actor, planId);
    return 'Two ideas written. Read and change them, then write the words.';
  });
}

export async function saveIdea(_previous: Result | null, form: FormData): Promise<Result> {
  return inBrand(form, async ({ actor }, planId) => {
    const letter = read(form, 'letter', 1);
    if (letter !== 'A' && letter !== 'B') return no('Unknown idea.');
    const assets = read(form, 'assets', 3000).split('\n').map((line) => line.trim()).filter(Boolean).slice(0, 20).map((line) => { const [ref, until = ''] = line.split('|').map((part) => part.trim()); return { ref: ref.slice(0, 300), until: until || null }; });
    if (assets.some(({ until }) => until && !validDay(until))) return no('Write the end of the rights as 2027-01-31, after a | sign.');
    const idea = Object.fromEntries(Object.entries(IDEA_FIELDS).map(([key, [, max]]) => [key, read(form, key, max)])) as Idea;
    await saveConcepts(actor, planId, [{ letter, ...idea, assets, byAi: false }]);
    await addIdeaPieces(actor, planId);
    return 'Saved.';
  });
}

export async function submitCampaign(_previous: Result | null, form: FormData): Promise<Result> {
  return inBrand(form, async ({ actor }, planId) => `Version ${await submit(actor, planId)} is with the reviewers.`);
}
export async function decideCampaign(_previous: Result | null, form: FormData): Promise<Result> {
  return inBrand(form, async ({ actor }, planId) => {
    const kind = read(form, 'kind');
    if (!isReview(kind)) return no('Unknown sign-off.');
    const result = await decide(actor, planId, { kind, approved: form.get('approved') === '1', reason: read(form, 'reason', 600), fingerprint: read(form, 'fingerprint') });
    return result === 'approved' ? 'All four sign-offs are given. The campaign is approved.' : result === 'one' ? `${REVIEWS[kind].label} signed off.` : 'Sent back to the writer.';
  });
}

export async function scheduleCampaign(_previous: Result | null, form: FormData): Promise<Result> {
  return inBrand(form, async ({ actor }, planId) => `${await schedule(actor, planId)} batches written down. Nothing has gone out.`);
}
export async function sendNext(_previous: Result | null, form: FormData): Promise<Result> {
  return inBrand(form, async ({ actor }, planId) => {
    const problem = read(form, 'problem');
    const done = await dispatch(actor, planId, simulated(Object.hasOwn(PROBLEMS, problem) ? problem as Problem : 'none'));
    const text = `${done.sent ? `Simulated: ${done.sent} batches to ${done.people.toLocaleString('en-IN')} made-up people.` : 'No batch went out.'}${done.skipped ? ` ${done.skipped} left out because they opted out.` : ''}`;
    return done.failed || done.unknown ? no(`${text} ${done.failed ? 'One batch was refused, so the campaign stopped.' : 'One batch had no answer. Say below whether it went out.'}`) : text;
  });
}
export async function settleBatch(_previous: Result | null, form: FormData): Promise<Result> {
  return inBrand(form, async ({ actor }, planId) => { await settleJob(actor, planId, Number(form.get('jobId')), form.get('out') === '1'); return 'Noted.'; });
}
export async function moveCampaign(_previous: Result | null, form: FormData): Promise<Result> {
  return inBrand(form, async ({ actor }, planId) => { const to = read(form, 'to'); if (to !== 'paused' && to !== 'running' && to !== 'cancelled') return no('Unknown step.'); await move(actor, planId, to); return to === 'paused' ? 'Paused.' : to === 'running' ? 'Going on.' : 'Cancelled.'; });
}
export async function optOut(_previous: Result | null, form: FormData): Promise<Result> {
  return inBrand(form, async ({ actor }, planId) => `${await sampleOptOuts(actor, planId)} made-up people opted out.`);
}
export async function finishCampaign(_previous: Result | null, form: FormData): Promise<Result> {
  return inBrand(form, async ({ actor }, planId) => { await finish(actor, planId); return 'Finished. The made-up orders are in the results.'; });
}
export async function enterSpent(_previous: Result | null, form: FormData): Promise<Result> {
  return inBrand(form, async ({ actor }, planId) => { const text = read(form, 'spent', 20); const spent = text ? toMinor(text) : null; if (text && spent === null) return no('Enter the cost in rupees, such as 18,500.'); await saveSpent(actor, planId, spent); return 'Saved.'; });
}

// ---- Setup ----
export async function saveSwitches(_previous: Result | null, form: FormData): Promise<Result> {
  return inBrand(form, async ({ actor, user }) => {
    if (!actor.caps.has('administrator')) return adminsOnly;
    const change = { enabled: form.get('enabled') === 'on', dataMode: form.get('dataMode') === 'live' ? 'live' as const : 'sample' as const, paused: form.get('paused') === 'on' };
    await saveSettings(actor.projectId, user.id, change);
    await audit(actor, null, 'switches saved', `${change.enabled ? 'on' : 'off'}, ${change.dataMode}${change.paused ? ', sending paused' : ''}`);
    return 'Saved.';
  }, { evenOff: true });
}
export async function saveRules(_previous: Result | null, form: FormData): Promise<Result> {
  return inBrand(form, async ({ actor, user, settings }) => {
    if (!actor.caps.has('administrator')) return adminsOnly;
    const limits = { targetWeeks: [1, 52], marginFloor: [0, 90], safety: [0, 1e6], taxPct: [0, 50], staleHours: [1, 720], skipBoughtDays: [0, 365], skipMessagedDays: [0, 90], holdoutPct: [5, 50], returnDays: [0, 120] } as const;
    const rules = { ...settings.rules };
    for (const [key, [min, max]] of Object.entries(limits)) {
      const value = number(form, key, min, max);
      if (value === undefined || value === null && key !== 'taxPct') return no(`Check the value for “${key === 'taxPct' ? 'tax' : key}”: it must be from ${min} to ${max}.`);
      (rules as Record<string, number | null>)[key] = value;
    }
    const variable = read(form, 'variable', 20);
    rules.variable = variable ? toMinor(variable) : null;
    if (variable && rules.variable === null) return no('Enter the delivery and payment cost in rupees, such as 150.');
    await saveSettings(actor.projectId, user.id, { rules });
    await audit(actor, null, 'rules saved', JSON.stringify(rules));
    return 'Saved. Campaigns in review are checked against the new rules.';
  }, { evenOff: true });
}
export async function saveMember(_previous: Result | null, form: FormData): Promise<Result> {
  return inBrand(form, async ({ actor }) => {
    if (!actor.caps.has('administrator')) return adminsOnly;
    const userId = Number(form.get('userId'));
    const capabilities = form.getAll('cap').map(String).filter(isCapability);
    const db = await getDb();
    const [person] = await db.select({ name: users.name }).from(users).where(eq(users.id, userId));
    if (!person) return no('Choose a person.');
    await db.insert(marketingMembers).values({ projectId: actor.projectId, userId, capabilities }).onConflictDoUpdate({ target: [marketingMembers.projectId, marketingMembers.userId], set: { capabilities } });
    await audit(actor, null, 'roles saved', `User ${userId}: ${capabilities.join(', ') || 'none'}`);
    return `Saved for ${person.name}.`;
  }, { evenOff: true });
}
export async function saveStockKey(_previous: Result | null, form: FormData): Promise<Result> {
  if (!await adminUser()) return no('Admins only.');
  const key = read(form, 'key', 4000).replace(/^(?:Authorization\s*:\s*)/i, '').replace(/^Bearer\s+/i, '').replace(/^(['"])(.*)\1$/, '$2').trim();
  if (!/^[\x21-\x7e]{8,4000}$/.test(key)) return no('Paste the whole key, without spaces.');
  return inBrand(form, async ({ actor }) => { await connectStock(key); await audit(actor, null, 'stock key saved'); return 'Key accepted and saved, encrypted. Now enter the brand’s name below.'; }, { evenOff: true });
}
export async function dropStockKey(_previous: Result | null, form: FormData): Promise<Result> {
  if (!await adminUser()) return no('Admins only.');
  return inBrand(form, async ({ actor }) => { await disconnectStock(); await audit(actor, null, 'stock key removed'); return 'Key removed.'; }, { evenOff: true });
}
export async function saveStockName(_previous: Result | null, form: FormData): Promise<Result> {
  if (!await adminUser()) return no('Admins only.');
  return inBrand(form, async ({ actor }) => {
    const names = [...new Set(read(form, 'names', 300).split(',').map((name) => name.trim()).filter(Boolean))].slice(0, 5);
    if (!names.length) return no('Enter at least one name.');
    await nameBrand(actor.projectId, names);
    return 'Saved. Read the products now.';
  }, { evenOff: true });
}
/** Read the sales a campaign is judged by. They are kept, so that opening the page asks nobody. */
export async function readEffect(_previous: Result | null, form: FormData): Promise<Result> {
  return inBrand(form, async ({ actor }, planId) => {
    if (!actor.caps.has('analyst')) return no('You need the analyst role.');
    const campaign = await openCampaign(actor, planId);
    if (campaign?.head?.dataMode !== 'live') return no('Only a campaign with a real product can be compared.');
    const { startDate, endDate } = campaign.plan;
    const span = startDate && endDate ? resultDays(startDate, endDate, intelligenceScope({ period: 'today' }).end) : null;
    if (!span) return no('The first day of the campaign has to be over.');
    await setMeta(effectKey(planId), await readSales(actor.projectId, { before: span.before, during: span.during, after: span.after }));
    await audit(actor, planId, 'sales read', `${span.before.start} to ${(span.after ?? span.during).end}`);
    return 'Sales read.';
  });
}
export async function refreshStock(_previous: Result | null, form: FormData): Promise<Result> {
  return inBrand(form, async ({ actor }) => {
    if (!actor.caps.has('administrator') && !actor.caps.has('merchandising')) return no('You need the administrator or merchandising role.');
    const { count, dropped, cut } = await readStock(actor.projectId);
    await audit(actor, null, 'products read', `${count} products`);
    return `${count.toLocaleString('en-IN')} products read.${dropped ? ` ${dropped} rows were left out: another brand, or no price.` : ''}${cut ? ' Only the 3,000 colours and sizes with the most stock are kept.' : ''}`;
  }, { evenOff: true });
}
/** Everything a brand needs to show real products: its name in Sales & Stock, a reading, and the switch. */
export async function startLive(_previous: Result | null, form: FormData): Promise<Result> {
  return inBrand(form, async ({ actor, user }) => {
    if (!actor.caps.has('administrator')) return adminsOnly;
    const project = (await getProjects()).find(({ id }) => id === actor.projectId);
    if (!project) return no('You cannot open this brand.');
    if (!(await stockAccess()).brands[actor.projectId]?.length) {
      if (!await adminUser()) return no('An admin has to choose the brand’s name in Sales & Stock first.');
      await nameBrandAs(actor.projectId, brandName(project.name));
    }
    const { count } = await readStock(actor.projectId);
    await saveSettings(actor.projectId, user.id, { enabled: true, dataMode: 'live' });
    await audit(actor, null, 'real products switched on', `${count} products`);
    return `${count.toLocaleString('en-IN')} products read.`;
  }, { evenOff: true });
}
export async function pauseEverything(_previous: Result | null, form: FormData): Promise<Result> {
  if (!await adminUser()) return no('Admins only.');
  return inBrand(form, async ({ actor }) => { const paused = form.get('to') === 'paused'; await pauseAll(paused); await audit(actor, null, paused ? 'all sending paused' : 'all sending allowed'); return paused ? 'Sending is stopped for every brand.' : 'Sending is allowed again.'; }, { evenOff: true });
}
export async function makeChatKey(_previous: Result | null, form: FormData): Promise<Result> {
  return inBrand(form, async ({ actor }) => actor.caps.size ? `Copy it now, it is not shown again: ${await makeToken(actor, read(form, 'label', 60) || 'ChatGPT')}` : no('You have no role for this brand.'));
}
export async function removeChatKey(_previous: Result | null, form: FormData): Promise<Result> {
  return inBrand(form, async ({ actor }) => { await removeToken(actor, Number(form.get('tokenId'))); return 'Removed.'; });
}
