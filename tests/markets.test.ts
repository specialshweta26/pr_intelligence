import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { intelligenceScope } from '../lib/intelligence-scope';
import { isHomeHandle, marketOf } from '../lib/markets';

const dir = mkdtempSync(join(tmpdir(), 'agilitas-markets-'));
before(() => { process.env.PGLITE_DIR = dir; delete process.env.DATABASE_URL; delete process.env.DEMO_MODE; });
after(() => rmSync(dir, { recursive: true, force: true }));

type Item = { source: string; title?: string; content: string; community?: string; author?: string; country?: string; language?: string };
const cases: [Item, string][] = [
  [{ source: 'googlenews', title: 'HOKA enters India with Agilitas - WWD', content: '', community: 'WWD' }, 'in:text'],
  [{ source: 'googlenews', title: 'HOKA opens a store - The Times of India', content: '', community: 'The Times of India' }, 'in:publisher'],
  [{ source: 'googlenews', title: 'Running in Indianapolis - Gear Patrol', content: '', community: 'Gear Patrol' }, 'us:publisher'],
  [{ source: 'googlenews', title: 'Running in Indianapolis - Local Paper', content: '', community: 'Local Paper' }, 'unknown:'],
  [{ source: 'instagram', content: 'New pair #hokaindia', community: '#hoka', language: 'en' }, 'in:text'],
  [{ source: 'instagram', content: 'Only ₹4,999', community: '#one8' }, 'in:text'],
  [{ source: 'youtube', content: 'London run club in HOKA', author: 'Runner ' }, 'gb:text'],
  [{ source: 'lemmy', content: 'My shoes', country: 'ml' }, 'unknown:'],
  [{ source: 'newsdata', content: 'Shoe sale', country: 'us' }, 'us:publisher'],
  [{ source: 'instagram', content: 'जूते', language: 'hi' }, 'in:language'],
  [{ source: 'bluesky', content: 'Love these shoes', language: 'en' }, 'unknown:'],
  [{ source: 'googlenews', title: 'Best trail shoes - Women’s Health', content: '', community: 'Women’s Health' }, 'us:publisher'],
  [{ source: 'googlenews', title: 'Agilitas signs a new brand - WWD', content: '', community: 'WWD' }, 'in:text'],
];

test('an item is placed by its text, then its publisher, then an Indian language', () => {
  for (const [{ source, content, ...item }, expected] of cases) assert.equal(marketOf({ platform: source, body: content, ...item }), expected, content || item.title);
  assert.deepEqual(['hoka_ind', 'brand.india', 'one8globalstore', 'hoka'].map(isHomeHandle), [true, true, false, false]);
});

test('Postgres places items the same way, and every split count equals its evidence link', async () => {
  const { getDb } = await import('../lib/db');
  const { mentions, projects } = await import('../lib/db/schema');
  const { getIntelligenceEvidence, getSplitPulse } = await import('../lib/intelligence-query');
  const db = await getDb();
  const [project] = await db.insert(projects).values({ name: 'Market test' }).returning();
  await db.insert(mentions).values(cases.map(([{ source, ...item }], index) => ({ ...item, projectId: project.id, source,
    kind: item.title || source === 'newsdata' ? 'article' as const : 'post' as const, externalId: `market-${index}`, publishedAt: new Date(Date.now() - 60_000) })));
  const scope = { ...intelligenceScope({ period: '7d' }), brand: project.id };
  const count = async (filters: Partial<typeof scope>) => (await getIntelligenceEvidence({ project, scope: { ...scope, ...filters } }, { page: 1 })).total;

  const rows = (await getSplitPulse({ project, scope }, 'market'));
  const sum = (section: string, detail: string, label?: string) => rows.filter((row) => row.section === section && row.detail === detail && (!label || row.label === label))
    .reduce((total, { items }) => total + Number(items), 0);
  for (const placed of new Set(cases.map(([, expected]) => expected))) {
    const [market, basis] = placed.split(':');
    const expected = cases.filter(([, value]) => value === placed).length;
    if (basis) assert.equal(sum('basis', market, basis), expected, placed);
    assert.equal(await count({ market, basis: (basis || undefined) as typeof scope.basis }), expected, placed);
  }
  for (const market of ['in', 'gb', 'us', 'unknown']) assert.equal(sum('side', market), await count({ market }), market);
  assert.equal(await count({ market: 'other' }), 4);

  for (const row of (await getSplitPulse({ project, scope }, 'language')).filter(({ section }) => section === 'side'))
    assert.equal(Number(row.items), await count({ language: row.detail!, kind: row.kind }), row.detail!);
  for (const row of (await getSplitPulse({ project, scope }, 'platform')).filter(({ section }) => section === 'voice'))
    assert.equal(Number(row.items), await count({ author: row.label, source: row.detail!, kind: row.kind }), row.label);
});

test('a handle day shows its posts, comment tone and follower reading, and leaves gaps empty', async () => {
  const { handlePoints } = await import('../lib/handle-trend');
  const now = new Date('2026-12-15T06:00:00Z');
  const scope = intelligenceScope({ period: '7d' }, now);
  const key = 'instagram:1';
  const points = handlePoints(scope, [{ key, platform: 'instagram', identifier: '1', label: '@a', posts: [{ id: 'p', date: '2026-12-13T19:00:00Z', title: '', likes: 5, comments: 1 }] }],
    new Map([[key, [{ day: '2026-12-14', value: 900 }]]]), [{ account: '1', day: '2026-12-14', positive: 3, negative: 1, classified: 4 }], () => '/x', now);
  // 19:00 UTC on the 13th is already the 14th in India.
  assert.deepEqual(points.find((point) => point.key === '2026-12-14')!.values[key], { items: 1, previous: 0, interactions: 6, net: 50, followers: 900 });
  assert.deepEqual(points.find((point) => point.key === '2026-12-13')!.values[key], { items: 0, previous: 0, interactions: null, net: null, followers: null });
});

test('a brand opens on India by its own rule, and every other choice still reaches the rest', async () => {
  const { eq } = await import('drizzle-orm');
  const { getDb } = await import('../lib/db');
  const { mentions, projects } = await import('../lib/db/schema');
  const { defaultMarket } = await import('../lib/markets');
  const { projectCoverage } = await import('../lib/one8-coverage');
  const { getIntelligenceEvidence } = await import('../lib/intelligence-query');
  const db = await getDb();
  const region = (value: string) => value.startsWith('in:') ? 'in' : value === 'unknown:' ? 'unknown' : 'other';
  const total = (name: string) => cases.filter(([, value]) => region(value) === name).length;
  for (const [marketMode, india, unknown] of [['all', cases.length, total('unknown')], ['strict', total('in'), total('unknown')], ['home', total('in') + total('unknown'), 0]] as const) {
    const [project] = await db.insert(projects).values({ name: `Market ${marketMode}`, marketMode }).returning();
    const saved = await db.insert(mentions).values(cases.map(([{ source, ...item }], index) => ({ ...item, projectId: project.id, source,
      externalId: `m-${index}`, publishedAt: new Date(Date.now() - 60_000) }))).returning({ id: mentions.id });
    const pages = async (market?: string) => (await db.select({ id: mentions.id }).from(mentions).where(projectCoverage(project, market).where)).length;
    const evidence = async (market?: string) => (await getIntelligenceEvidence({ project, scope: { ...intelligenceScope({ period: '7d', market }), brand: project.id } }, { page: 1 })).total;
    assert.equal(await pages(), india, marketMode);
    assert.equal(await evidence(defaultMarket(marketMode)), india, marketMode);
    for (const [market, expected] of [['unknown', unknown], ['other', total('other')], ['all', cases.length]] as const) {
      assert.equal(await pages(market), expected, `${marketMode} ${market}`);
      assert.equal(await evidence(market), expected, `${marketMode} ${market}`);
    }
    // A correction by hand wins over the rules, and clearing it restores them.
    const foreign = saved[cases.findIndex(([, value]) => value === 'us:publisher')].id;
    const before = await pages('in');
    await db.update(mentions).set({ marketOverride: 'in' }).where(eq(mentions.id, foreign));
    assert.equal(await pages('in'), before + 1);
    await db.update(mentions).set({ marketOverride: null }).where(eq(mentions.id, foreign));
    assert.equal(await pages('in'), before);
    await db.delete(projects).where(eq(projects.id, project.id));
  }
});
