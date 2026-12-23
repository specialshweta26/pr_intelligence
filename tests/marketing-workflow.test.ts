import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { eq } from 'drizzle-orm';
import type { Actor } from '../lib/marketing/access';
import type { Capability } from '../lib/marketing/workflow';

const dir = mkdtempSync(join(tmpdir(), 'agilitas-marketing-'));
process.env.PGLITE_DIR = dir; delete process.env.DATABASE_URL; delete process.env.DEMO_MODE;
after(() => rmSync(dir, { recursive: true, force: true }));

type M = typeof import('../lib/marketing/campaigns');
let m: M; let db: Awaited<ReturnType<typeof import('../lib/db')['getDb']>>; let schema: typeof import('../lib/db/schema');
let writer: Actor, reviewer: Actor, other: Actor, brandId: number, otherId: number;
const now = new Date('2026-12-23T06:00:00Z');
const input = { article: 'SAMPLE-A', discountPct: 20, units: 300, budget: 20_000_00, startDate: '2027-01-04', endDate: '2027-01-10', audience: { skipBoughtDays: 14, skipMessagedDays: 3, holdoutPct: 10, segmentId: null, segmentName: null } };
const actor = (userId: number, projectId: number, ...caps: Capability[]): Actor => ({ userId, projectId, caps: new Set(caps), via: 'app' });

before(async () => {
  [m, schema] = await Promise.all([import('../lib/marketing/campaigns'), import('../lib/db/schema')]);
  db = await (await import('../lib/db')).getDb();
  const people = await db.insert(schema.users).values(['w', 'r'].map((name) => ({ name, email: `${name}@test.invalid`, passwordHash: 'x' }))).returning();
  const brands = await db.insert(schema.projects).values(['Synthetic one', 'Synthetic two'].map((name) => ({ name }))).returning();
  [brandId, otherId] = brands.map(({ id }) => id);
  writer = actor(people[0].id, brandId, 'analyst', 'creator', 'crm', 'reviewer');
  reviewer = actor(people[1].id, brandId, 'reviewer', 'merchandising', 'crm', 'budget');
  other = actor(people[1].id, otherId, 'analyst', 'creator', 'reviewer', 'crm');
  const { saveSettings } = await import('../lib/marketing/access');
  const { SAMPLE_RULES } = await import('../lib/marketing/sample');
  const { BRAND_RULES } = await import('../lib/marketing/workflow');
  for (const id of [brandId, otherId]) await saveSettings(id, people[0].id, { enabled: true, rules: { ...BRAND_RULES, ...SAMPLE_RULES } });
});

async function plan(name: string) {
  const [row] = await db.insert(schema.campaignPlans).values({ projectId: brandId, name, goal: 'awareness', createdBy: writer.userId }).returning();
  return row.id;
}
/** A campaign with both ideas written, ready to submit. */
async function written(name: string, days = input) {
  const id = await plan(name);
  await m.saveBrief(writer, id, 0, days, now);
  await m.saveConcepts(writer, id, [{ letter: 'A', name: 'Morning', idea: 'Early runners own the empty city streets', imageBrief: '', videoBrief: '' }, { letter: 'B', name: 'Team', idea: 'Friends finish training together after work', imageBrief: '', videoBrief: '' }]);
  assert.equal(await m.addIdeaPieces(writer, id), 8);
  assert.equal(await m.addIdeaPieces(writer, id), 0, 'pressing it twice adds nothing');
  const { CHANNELS } = await import('../lib/campaign-content');
  for (const piece of (await m.openCampaign(writer, id))!.pieces) await db.update(schema.campaignContent).set({ parts: Object.fromEntries(Object.keys(CHANNELS[piece.channel as 'email'].parts).map((key) => [key, '20% off'])) }).where(eq(schema.campaignContent.id, piece.id));
  return id;
}
const mark = async (id: number) => (await m.openCampaign(writer, id))!.fingerprint!;
const status = async (id: number) => (await m.openCampaign(writer, id))!.status;
async function approved(name: string, days = input) {
  const id = await written(name, days);
  await m.submit(writer, id, now);
  for (const kind of ['brand', 'stock', 'customer', 'budget'] as const) await m.decide(reviewer, id, { kind, approved: true, reason: '', fingerprint: await mark(id) }, now);
  assert.equal(await status(id), 'approved');
  return id;
}

test('a brief is saved as versions, and a second editor with an old page is refused', async () => {
  const id = await plan('versions');
  assert.equal(await m.saveBrief(writer, id, 0, input, now), 1);
  assert.equal(await m.saveBrief(writer, id, 1, { ...input, discountPct: 10 }, now), 2);
  await assert.rejects(m.saveBrief(writer, id, 1, input, now), /Someone saved version 2/);
  const both = await Promise.allSettled([m.saveBrief(writer, id, 2, input, now), m.saveBrief(writer, id, 2, { ...input, discountPct: 5 }, now)]);
  assert.equal(both.filter(({ status: result }) => result === 'fulfilled').length, 1);
  const versions = await m.versionsOf(id);
  assert.deepEqual(versions.map(({ version }) => version), [3, 2, 1]);
  assert.ok(versions[0].evidence.every((entry) => entry.simulated && entry.asOf && entry.source) && versions[0].evidence.some(({ text }) => text.includes('1,000 units')));
  await assert.rejects(async () => db.update(schema.marketingVersions).set({ fingerprint: 'changed' }).where(eq(schema.marketingVersions.planId, id)), 'a saved version cannot be changed');
});

test('another brand cannot open, change or approve a campaign, and a role is needed for each step', async () => {
  const id = await written('roles');
  assert.equal(await m.openCampaign(other, id), null);
  await assert.rejects(m.saveBrief(other, id, 1, input, now), /not found/);
  await assert.rejects(m.submit(reviewer, id, now), /creator/);
  await m.submit(writer, id, now);
  await assert.rejects(m.decide(other, id, { kind: 'brand', approved: true, reason: '', fingerprint: await mark(id) }, now), /first|not found/i);
  await assert.rejects(m.decide(writer, id, { kind: 'brand', approved: true, reason: '', fingerprint: await mark(id) }, now), /someone else/, 'nobody approves their own work');
  await assert.rejects(m.decide(writer, id, { kind: 'budget', approved: true, reason: '', fingerprint: await mark(id) }, now), /budget/);
  await assert.rejects(m.decide(reviewer, id, { kind: 'brand', approved: false, reason: '', fingerprint: await mark(id) }, now), /what has to change/);
});

test('what is not ready cannot be submitted', async () => {
  const id = await plan('unready');
  await m.saveBrief(writer, id, 0, { ...input, discountPct: 45 }, now);
  await assert.rejects(m.submit(writer, id, now), /The most you can give/);
  const done = await written('claims');
  const [piece] = (await m.openCampaign(writer, done))!.pieces;
  await db.update(schema.campaignContent).set({ parts: { ...piece.parts, subject: 'Loved by 5000 runners' } }).where(eq(schema.campaignContent.id, piece.id));
  await assert.rejects(m.submit(writer, done, now), /5000/, 'a figure without a source');
  await db.update(schema.campaignContent).set({ parts: {} }).where(eq(schema.campaignContent.id, piece.id));
  await assert.rejects(m.submit(writer, done, now), /not written yet/);
  await db.update(schema.campaignContent).set({ parts: piece.parts }).where(eq(schema.campaignContent.id, piece.id));
  await m.saveConcepts(writer, done, [{ letter: 'A', name: 'x', idea: 'Early runners own the empty city streets', imageBrief: '', videoBrief: '', assets: [{ ref: 'photo-1', until: '2027-01-05' }] }]);
  await assert.rejects(m.submit(writer, done, now), /photo-1.*before the campaign does/);
  await m.saveConcepts(writer, done, [{ letter: 'A', name: 'x', idea: 'Friends finish training together after office', imageBrief: '', videoBrief: '', assets: [] }]);
  await assert.rejects(m.submit(writer, done, now), /nearly the same/);
});

test('any important change after approval takes the approval away and stops the sending', async () => {
  const id = await approved('changed');
  await db.update(schema.campaignPlans).set({ message: 'Another message' }).where(eq(schema.campaignPlans.id, id));
  assert.equal(await status(id), 'draft');
  await assert.rejects(m.schedule(reviewer, id, now), /sign-offs/);
  const two = await approved('price');
  const { sampleProducts } = await import('../lib/marketing/sample');
  const dearer = sampleProducts(now).map((product) => ({ ...product, price: product.price + 100 }));
  await assert.rejects(m.schedule(reviewer, two, now, dearer), /price changed/);
  await m.schedule(reviewer, two, now);
  const late = new Date(now.getTime() + 5 * 86_400_000);
  await assert.rejects(m.dispatch(reviewer, two, m.simulated('none'), late, sampleProducts(now)), /older than 48 hours/);
  const three = await approved('edited after scheduling');
  await m.schedule(reviewer, three, now);
  const [piece] = (await m.openCampaign(writer, three))!.pieces;
  await db.update(schema.campaignContent).set({ parts: { ...piece.parts, body: 'New' } }).where(eq(schema.campaignContent.id, piece.id));
  await assert.rejects(m.dispatch(reviewer, three, m.simulated('none'), now), /changed after it was approved/);
  const old = await m.openCampaign(writer, three);
  await assert.rejects(m.decide(reviewer, three, { kind: 'brand', approved: true, reason: '', fingerprint: 'old' }, now), /changed after you opened/);
  assert.equal(old!.status, 'draft');
});

test('a sample campaign goes from schedule to result, once, without the people held back or opted out', async () => {
  const id = await approved('full run');
  const twice = await Promise.allSettled([m.schedule(reviewer, id, now), m.schedule(reviewer, id, now)]);
  assert.equal(twice.filter(({ status: result }) => result === 'fulfilled').length, 1);
  assert.equal((await m.jobsOf(id)).length, 12, 'two channels, two ideas, three batches of 1,500');
  assert.equal(await m.sampleOptOuts(reviewer, id, 25), 25);
  assert.equal(await m.sampleOptOuts(reviewer, id, 25), 0, 'the same opt-out again changes nothing');
  const { groups } = m.sampleSegment(brandId, id, input.audience);
  const reached: string[] = [];
  const provider: Parameters<M['dispatch']>[2] = async (job) => { reached.push(...job.people); return m.simulated('none')(job); };
  const silent = await m.dispatch(reviewer, id, m.simulated('silent'), now);
  assert.deepEqual([silent.unknown, silent.sent], [1, 0]);
  const [unknown] = (await m.jobsOf(id)).filter(({ state }) => state === 'unknown');
  await assert.rejects(m.finish(reviewer, id), /not done/);
  await m.settleJob(reviewer, id, unknown.id, false);
  await assert.rejects(m.settleJob(reviewer, id, unknown.id, true), /already settled/);
  await m.move(reviewer, id, 'paused');
  await assert.rejects(m.dispatch(reviewer, id, provider, now), /paused/);
  await m.move(reviewer, id, 'running');
  const [one, two] = await Promise.allSettled([m.dispatch(reviewer, id, provider, now), m.dispatch(reviewer, id, provider, now)]);
  assert.equal([one, two].reduce((all, result) => all + (result.status === 'fulfilled' ? result.value.sent : 0), 0), 12, 'two runs at once send each batch once');
  assert.ok(reached.every((person) => groups.get(person) !== 'holdout'));
  assert.equal(reached.length, 2 * (9000 - 25));
  await m.finish(reviewer, id);
  const result = (await m.resultsOf((await m.openCampaign(writer, id))!, '2027-01-12'))!;
  assert.deepEqual([result.treatment.assigned, result.treatment.buyers, result.holdout.assigned, result.holdout.buyers, result.orders, result.received], [9000, 270, 1000, 20, 290, 580]);
  assert.deepEqual([result.result!.extraBuyers, result.result!.net, result.provisional, result.settled], [90, 52_000_00, true, '2027-02-09']);
  const shown = async (finished: boolean) => (await m.calendarOf(brandId, finished)).some(({ planId }) => planId === id);
  assert.deepEqual([await shown(false), await shown(true)], [false, true], 'a finished campaign stays in the calendar but clashes with nothing');
  const { saveSettings, settingsOf } = await import('../lib/marketing/access');
  const { rules } = await settingsOf(brandId);
  await saveSettings(brandId, writer.userId, { rules: { ...rules, variable: 900_00 } });
  assert.equal((await m.resultsOf((await m.openCampaign(writer, id))!, '2027-01-12'))!.result!.net, 52_000_00, 'a cost changed later leaves an old result alone');
  await saveSettings(brandId, writer.userId, { rules });
  await m.takeIn(brandId, id, [{ source: 'sample shop', externalId: `refund-${id}`, kind: 'refund', orderRef: `#S${id}-0`, net: -500_00, units: 1 }, { source: 'sample shop', externalId: `refund-${id}`, kind: 'refund', orderRef: `#S${id}-0`, net: -500_00, units: 1 }]);
  assert.equal((await m.resultsOf((await m.openCampaign(writer, id))!, '2027-03-01'))!.result!.net, 51_500_00);
});

test('a provider in trouble stops the campaign and partial failures are counted', async () => {
  const id = await approved('trouble');
  await m.schedule(reviewer, id, now);
  assert.equal((await m.dispatch(reviewer, id, m.simulated('down'), now)).failed, 1);
  assert.equal(await status(id), 'failed');
  await m.move(reviewer, id, 'running');
  const [bad] = (await m.jobsOf(id)).filter(({ state }) => state === 'failed');
  await m.settleJob(reviewer, id, bad.id, false);
  assert.equal((await m.dispatch(reviewer, id, m.simulated('part'), now)).sent, 12);
  assert.ok((await m.jobsOf(id)).every(({ state, failed, recipients, skipped }) => state === 'sent' && failed === Math.floor((recipients - skipped) / 20)));
});

test('a draft from outside saves words only, once, on known evidence and the right version', async () => {
  const id = await written('draft');
  const { version } = (await m.openCampaign(writer, id))!.head!;
  const draft = { expectedVersion: version, evidenceIds: ['E1'], copy: [{ concept: 'A' as const, channel: 'whatsapp', parts: { body: 'Now 20% off', button: 'See it' } }], assetRefs: [{ concept: 'A' as const, ref: 'photo-9' }], requestId: 'request-1' };
  const outside: Actor = { ...writer, via: 'mcp' };
  assert.deepEqual(await m.saveDraft(outside, id, draft), { version: version + 1, repeated: false });
  assert.deepEqual(await m.saveDraft(outside, id, draft), { version: version + 1, repeated: true });
  await assert.rejects(m.saveDraft(outside, id, { ...draft, requestId: 'request-2' }), /is at version/);
  await assert.rejects(m.saveDraft(outside, id, { ...draft, requestId: 'request-3', evidenceIds: ['E99'] }), /Unknown evidence/);
  await assert.rejects(m.saveDraft(outside, id, { ...draft, requestId: 'request-4', copy: [{ ...draft.copy[0], parts: { body: 'Now 70% off', button: 'x' } }] }), /70/);
  const now2 = (await m.openCampaign(writer, id))!;
  assert.deepEqual([now2.status, now2.concepts[0].assets[0].ref, now2.pieces.find(({ concept, channel }) => concept === 'A' && channel === 'whatsapp')!.parts.body], ['draft', 'photo-9', 'Now 20% off']);
});
