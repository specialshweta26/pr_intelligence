import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { eq } from 'drizzle-orm';
import { changeOf, coverageOpportunities, lines, parseDraft, resultDays, searchOpportunities } from '../lib/campaign-planner';
import type { BrandPulseRow } from '../lib/intelligence-query';
import { rank } from '../lib/portfolio';
import type { QueryRow, Window } from '../lib/search-console/report';

const dir = mkdtempSync(join(tmpdir(), 'agilitas-planner-'));
before(() => { process.env.PGLITE_DIR = dir; delete process.env.DATABASE_URL; delete process.env.DEMO_MODE; });
after(() => rmSync(dir, { recursive: true, force: true }));

const pulse = (label: string, kind: BrandPulseRow['kind'], figures: Partial<BrandPulseRow>): BrandPulseRow => ({ section: 'theme', label, detail: null, kind, items: 0, previous: 0, positive: 0, neutral: 0, mixed: 0, negative: 0, unclassified: 0, interactions: null, ...figures });
const evidence = (filters: Record<string, string>) => `/evidence?${new URLSearchParams(filters)}`;

test('coverage opportunities follow the counts, and each one links to its records', () => {
  const themes = rank([
    pulse('experience', 'post', { items: 40, negative: 10, positive: 5 }), pulse('experience', 'article', { items: 10 }),
    pulse('sport', 'audience', { items: 90, positive: 70 }), pulse('product', 'article', { items: 30, positive: 25, previous: 10 }),
    pulse('market', 'post', { items: 500, positive: 450, negative: 50 }), pulse('pricing', 'post', { items: 30, negative: 2, positive: 1 }), pulse('pricing', 'article', { items: 5 }),
  ]);
  const read = (compared: boolean) => coverageOpportunities(themes, { name: 'Acme', compared, evidence });
  assert.deepEqual(read(false).map(({ key }) => key), ['fix:experience', 'news:sport', 'praise:product'], 'the brand itself is no subject, and 2 complaints are too few');
  assert.deepEqual(read(true).map(({ key }) => key), ['fix:experience', 'news:sport', 'rising:product'], 'growth is claimed only when the earlier days were collected');
  const [fix] = read(false);
  assert.equal(fix.proof[0].text, '10 of 50 items about Quality & customer experience are negative, 20%.');
  assert.equal(fix.proof[0].href, '/evidence?theme=experience&sentiment=negative');
  for (const entry of read(true)) for (const field of Object.values(entry.start)) for (const line of lines(field, entry.proof.length)) assert.ok(line.proof.every((n) => entry.proof[n - 1]), `${entry.key} names a real source`);
});

const window: Window = { start: '2026-11-01', end: '2026-11-30', days: 30, previousStart: '2026-10-02', previousEnd: '2026-10-31', compared: true, preliminary: false, unread: 0 };
const search = (id: number, query: string, kind: QueryRow['kind'], now: number, earlier: number, more: Partial<QueryRow> = {}): QueryRow => ({ id, query, kind, segment: 'brand', intent: 'awareness', product: null, now: { clicks: now / 10, impressions: now, position: 2 }, before: { clicks: earlier / 10, impressions: earlier, position: 2 }, ...more });

test('searches about something else are not offered as demand for the brand', () => {
  const rows = [search(1, 'acme88', 'other', 9000, 20), search(2, 'acme shoes', 'brand', 5000, 2000), search(3, 'acme cap', 'brand', 800, 780),
    search(4, 'cricket shoes', 'other', 700, 690, { product: 'Cricket shoes', now: { clicks: 1, impressions: 700, position: 18 } }), search(5, 'cover drive', 'other', 900, 880, { now: { clicks: 1, impressions: 900, position: 18 } })];
  const list = searchOpportunities(rows, window, [], { name: 'Acme', link: (more) => `/search?${new URLSearchParams(more)}` });
  assert.deepEqual(list.find(({ key }) => key === 'search:rising')!.focus.terms, [{ id: 2, query: 'acme shoes' }]);
  assert.deepEqual(list.find(({ key }) => key === 'search:gap')!.focus.terms, [{ id: 4, query: 'cricket shoes' }]);
  assert.match(list.find(({ key }) => key === 'search:rising')!.proof[0].text, /5,000 impressions and 500 clicks in Google, 2,000 impressions the period before/);
  assert.ok(!searchOpportunities(rows, { ...window, compared: false }, [], { name: 'Acme', link: () => '/' }).some(({ key }) => key === 'search:rising'), 'no growth without an earlier period');
});

test('before, during and after have one length, and only days that are over count', () => {
  assert.equal(resultDays('2026-12-10', '2026-12-20', '2026-12-10'), null);
  assert.deepEqual(resultDays('2026-12-10', '2026-12-20', '2026-12-13'), { length: 3, running: true, before: { start: '2026-12-07', end: '2026-12-09' }, during: { start: '2026-12-10', end: '2026-12-12' }, after: null, afterFrom: '2026-12-24' });
  const ended = resultDays('2026-12-01', '2026-12-10', '2026-12-20')!;
  assert.deepEqual([ended.length, ended.before, ended.after, ended.afterFrom], [10, { start: '2026-11-21', end: '2026-11-30' }, null, '2026-12-21']);
  assert.deepEqual(resultDays('2026-12-01', '2026-12-10', '2026-12-21')!.after, { start: '2026-12-11', end: '2026-12-20' });
});

test('small numbers are not turned into large percentages', () => {
  assert.equal(changeOf(4, 1), 'too few'); assert.equal(changeOf(12, 0), '+12'); assert.equal(changeOf(150, 100), '+50%'); assert.equal(changeOf(50, 100), '-50%'); assert.equal(changeOf(null, 100), null);
});

test('the AI’s lines are kept only with a real source and no figure of its own', () => {
  const proof = [{ text: '10 of 1,250 items are negative.' }, { text: 'Second.' }];
  const draft = parseDraft(`Here: ${JSON.stringify({
    audience: [{ text: 'Buyers behind the 1250 items [9]', proof: [1] }, { text: 'Everyone', proof: [] }, { text: 'Nobody', proof: [7] }],
    message: [{ text: 'We cut returns by 40%', proof: [1] }, { text: 'one8 answers in plain words', proof: [1, 2, 2] }], channels: 'Instagram' })}`, proof, 'one8')!;
  assert.deepEqual(draft.fields, { audience: ['Buyers behind the 1250 items [1]'], message: ['one8 answers in plain words [1, 2]'], channels: [] });
  assert.equal(draft.dropped, 3);
  assert.equal(parseDraft('sorry', proof), null);
  assert.deepEqual(lines('First [1, 3]\n\n  Own idea \n[2]', 2), [{ text: 'First', proof: [1] }, { text: 'Own idea', proof: [] }]);
});

test('results of a brand count its own days, brand and search', async () => {
  const { getDb } = await import('../lib/db');
  const { mentions, projects, searchProperties, searchTermDays, searchTerms, campaignPlans } = await import('../lib/db/schema');
  const { coverageResults, orderResults, searchResults } = await import('../lib/campaign-results');
  const db = await getDb();
  const [project, other] = await db.insert(projects).values([{ name: 'Acme', keywords: ['acme'] }, { name: 'Other', keywords: ['other'] }]).returning();
  const span = resultDays('2026-12-04', '2026-12-06', '2026-12-10')!;
  const item = (projectId: number, id: string, day: string, topics: string[], sentiment: string) => ({ projectId, kind: 'article', source: 'newsdata', externalId: id, title: `Acme other ${id}`, url: `https://example.com/${id}`, publishedAt: new Date(`${day}T12:00:00+05:30`), fetchedAt: new Date('2026-11-01T00:00:00Z'), topics, sentiment });
  await db.insert(mentions).values([
    item(project.id, 'a', '2026-12-03', ['returns'], 'negative'), ...Array.from({ length: 6 }, (_, i) => item(project.id, `b${i}`, '2026-12-05', ['returns'], i ? 'positive' : 'negative')),
    item(project.id, 'c', '2026-12-08', ['cricket'], 'positive'), item(other.id, 'd', '2026-12-05', ['returns'], 'negative'),
  ] as never);
  const coverage = await coverageResults(project, 'all', { theme: 'experience' }, span, false);
  const row = (label: RegExp) => coverage.find((entry) => label.test(entry.label))!;
  assert.deepEqual([row(/^News/).before.value, row(/^News/).during.value, row(/^News/).after!.value, row(/^News/).change], [1, 6, 1, '+5']);
  assert.deepEqual([row(/^Items about/).during.value, row(/^Negative items/).during.value, row(/^Items about/).after!.value], [6, 1, 0]);
  assert.equal(row(/^Net sentiment/).during.value, 67);
  assert.ok(!coverage.some(({ label }) => /comments/.test(label)), 'comments are for the owner and admins');
  assert.match(row(/^News/).during.href!, /start=2026-12-04&end=2026-12-06/);

  const link = () => '/search';
  assert.equal(await searchResults(project.id, {}, span, link), null, 'not connected');
  const days = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`2026-12-0${i + 1}`, 1]));
  await db.insert(searchProperties).values({ projectId: project.id, property: 'sc-domain:acme.test', account: 'a@b.test', days, finalDay: '2026-12-08', firstDay: '2026-12-01', readAt: new Date() } as never);
  const [term] = await db.insert(searchTerms).values({ projectId: project.id, query: 'acme shoes', kind: 'brand', segment: 'brand', intent: 'awareness' }).returning();
  await db.insert(searchTermDays).values([['2026-12-02', 100], ['2026-12-05', 260], ['2026-12-08', 90]].map(([day, impressions]) => ({ projectId: project.id, day: String(day), termId: term.id, clicks: 5, impressions: Number(impressions), position: 1 })));
  const searches = (await searchResults(project.id, { terms: [{ id: term.id, query: term.query }] }, span, link))!;
  assert.deepEqual([searches[0].before.value, searches[0].during.value, searches[0].change, searches[0].after!.value], [100, 260, '+160%', null], 'Google has not finished 9 December');
  assert.equal(await orderResults(project.id, span, '2026-12-10'), null);

  await db.insert(campaignPlans).values({ projectId: project.id, name: 'Plan', goal: 'trust' });
  await db.delete(projects).where(eq(projects.id, project.id));
  assert.equal((await db.select().from(campaignPlans)).length, 0, 'a brand’s campaigns go with it');
});
