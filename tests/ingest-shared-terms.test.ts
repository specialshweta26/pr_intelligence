import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { eq } from 'drizzle-orm';

const dir = mkdtempSync(join(tmpdir(), 'agilitas-shared-terms-'));
before(() => { process.env.PGLITE_DIR = dir; delete process.env.DATABASE_URL; delete process.env.DEMO_MODE; });
after(() => rmSync(dir, { recursive: true, force: true }));

test('a brand whose searches share a word is collected, and a broken-off reading is read again', async (t) => {
  const { getDb } = await import('../lib/db');
  const { mentions, projects, sourceCursors } = await import('../lib/db/schema');
  const { ingestProject } = await import('../lib/ingest');
  const { saveCursors } = await import('../lib/source-cursors');
  const db = await getDb();
  const queryPlan = { brief: 'Synth shoes', concepts: [
    { id: 'brand', label: 'Synth', role: 'subject', terms: ['Synthshoe'] }, { id: 'shoes', label: 'Shoes', role: 'context', terms: ['running'] }, { id: 'caps', label: 'Caps', role: 'context', terms: ['cap'] },
  ], queries: [
    { id: 'a', name: 'Shoes', all: ['brand', 'shoes'], none: [], enabled: true }, { id: 'b', name: 'Caps', all: ['brand', 'caps'], none: [], enabled: true },
  ] } as unknown as NonNullable<typeof projects.$inferSelect['queryPlan']>;
  const [project] = await db.insert(projects).values({ name: 'Synth', keywords: ['Synthshoe'], queryPlan }).returning();

  const prior = process.env.NEWSAPI_AI_KEY;
  process.env.NEWSAPI_AI_KEY = 'fixture-only';
  const real = globalThis.fetch;
  let reads = 0;
  globalThis.fetch = (async (input: string | URL | Request) => {
    if (!/newsapi\.ai|eventregistry/.test(String(input instanceof Request ? input.url : input))) return new Response('', { status: 404 });
    reads++;
    const at = new Date(Date.now() - 3600_000).toISOString();
    return Response.json({ articles: { results: [{ uri: '1', url: 'https://news.example/1', title: 'Synthshoe launches a running shoe', body: 'The Synthshoe running range is here.', dateTimePub: at, dateTime: at, lang: 'eng', source: { title: 'News', uri: 'news.example' } }] } });
  }) as typeof fetch;
  t.after(() => { globalThis.fetch = real; if (prior === undefined) delete process.env.NEWSAPI_AI_KEY; else process.env.NEWSAPI_AI_KEY = prior; });

  await ingestProject(project);
  assert.equal((await db.select().from(mentions).where(eq(mentions.projectId, project.id))).length, 1);
  const cursors = () => db.select().from(sourceCursors).where(eq(sourceCursors.source, 'newsapi_ai'));
  assert.deepEqual((await cursors()).map(({ term }) => term), ['Synthshoe']);
  await ingestProject(project);
  assert.equal(reads, 1, 'read once a day');
  await db.delete(sourceCursors);
  await ingestProject(project);
  assert.equal(reads, 2, 'without a saved resume point it is read again');
  await saveCursors(project.id, 'rss', ['same', 'same'], { ok: true, startedAt: new Date(), count: 0 });
});
