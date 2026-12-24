import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { eq } from 'drizzle-orm';
import { instagramWatchlistReportKey, type InstagramWatchlistReport } from '../lib/instagram-watchlist';

const dir = mkdtempSync(join(tmpdir(), 'agilitas-instagram-'));
before(() => {
  Object.assign(process.env, { PGLITE_DIR: dir, META_ACCESS_TOKEN: 'fixture-only', INSTAGRAM_USER_ID: '456' });
  delete process.env.DATABASE_URL; delete process.env.DEMO_MODE;
});
after(() => rmSync(dir, { recursive: true, force: true }));

test('one refresh checks the whole watchlist until the weekly quota is used, and the next skips fresh tags', async (t) => {
  const { getDb, getMeta } = await import('../lib/db');
  const { projects } = await import('../lib/db/schema');
  const { ingestProject } = await import('../lib/ingest');
  const { reserveInstagramHashtag } = await import('../lib/instagram-hashtag-budget');
  const searched: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string | URL) => {
    const url = new URL(input);
    if (url.hostname !== 'graph.facebook.com') throw new Error('offline');
    const tag = url.searchParams.get('q');
    if (tag) { searched.push(tag); return Response.json({ data: [{ id: String(searched.length) }] }); }
    return Response.json({ data: [] });
  });
  const tags = Array.from({ length: 27 }, (_, index) => `brandtag${String.fromCharCode(97 + index % 26)}${index}`);
  const db = await getDb();
  const [project] = await db.insert(projects).values({ name: 'Watchlist test', keywords: ['brand'], instagramHashtags: tags }).returning();
  for (const tag of [...tags.slice(0, 6), ...Array.from({ length: 13 }, (_, index) => `other${index}`)]) await reserveInstagramHashtag('456', tag);
  const states = async () => Object.groupBy((await getMeta<InstagramWatchlistReport>(instagramWatchlistReportKey(project.id)))!.results, ({ state }) => state);

  await ingestProject(project);
  assert.deepEqual([...searched].sort(), tags.slice(0, 17).sort());
  assert.equal((await states()).ok?.length, 17);
  assert.deepEqual((await states()).quota?.map(({ tag }) => tag), tags.slice(17));

  searched.length = 0;
  await ingestProject(project);
  assert.deepEqual(searched, [tags[0]]);
  assert.equal((await states()).ok?.length, 17);
  await db.delete(projects).where(eq(projects.id, project.id));
});

test('a project refresh reads comments on every owned account, even when one account fails', async (t) => {
  const { getDb } = await import('../lib/db');
  const { instagramAudienceItems, instagramOwnedAccounts, projects } = await import('../lib/db/schema');
  const { refreshProjectAudience } = await import('../lib/instagram-audience');
  const timestamp = new Date(Date.now() - 3_600_000).toISOString();
  t.mock.method(console, 'error', () => {});
  t.mock.method(globalThis, 'fetch', async (input: string | URL) => {
    const path = new URL(input).pathname.replace('/v21.0/', '');
    if (path === '70100000') return Response.json({ error: { code: 190 } }, { status: 400 });
    if (path === '70200000') return Response.json({ id: '70200000', username: 'brand' });
    if (path === '70200000/media') return Response.json({ data: [{ id: '80100000', media_type: 'IMAGE' }] });
    if (path === '80100000/comments') return Response.json({ data: [
      { id: '90100000', text: 'Love these shoes', timestamp, username: 'fan', replies: { data: [
        { id: '90200000', text: 'Me too', timestamp, username: 'friend' }, { id: '90300000', text: 'Thank you', timestamp, username: 'brand' },
      ] } },
    ] });
    if (path === '70200000/tags') return Response.json({ error: { code: 10 } }, { status: 400 });
    return Response.json({ data: [] });
  });
  const db = await getDb();
  const [project] = await db.insert(projects).values({ name: 'Audience test', keywords: ['brand'] }).returning();
  await db.insert(instagramOwnedAccounts).values(['70100000', '70200000'].map((accountId) => ({ projectId: project.id, accountId })));

  assert.deepEqual(await refreshProjectAudience(project), { items: 2, refreshed: 1, failed: 1 });
  await refreshProjectAudience(project);
  const saved = await db.select().from(instagramAudienceItems).where(eq(instagramAudienceItems.projectId, project.id));
  assert.deepEqual(saved.map(({ source }) => source).sort(), ['comment', 'reply']);
  await db.delete(projects).where(eq(projects.id, project.id));
});

test("a brand reads hashtags with its own connected account, so other brands do not use up its weekly limit", async (t) => {
  const { getDb, getMeta } = await import('../lib/db');
  const { instagramOwnedAccounts, projects } = await import('../lib/db/schema');
  const { ingestProject } = await import('../lib/ingest');
  const { reserveInstagramHashtag } = await import('../lib/instagram-hashtag-budget');
  const askedAs: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string | URL) => {
    const url = new URL(input);
    if (url.hostname !== 'graph.facebook.com') throw new Error('offline');
    if (url.pathname.endsWith('/recently_searched_hashtags')) return Response.json({ data: Array.from({ length: 30 }, (_, id) => ({ id })) });
    if (url.searchParams.get('q') === 'refused') return Response.json({ error: { message: 'Invalid parameter' } }, { status: 400 });
    if (url.searchParams.has('q')) { askedAs.push(url.searchParams.get('user_id')!); return Response.json({ data: [{ id: '1' }] }); }
    return Response.json({ data: [] });
  });
  for (let i = 0; i < 30; i++) await reserveInstagramHashtag('456', `taken${i}`);
  const db = await getDb();
  const [project] = await db.insert(projects).values({ name: 'Own account', keywords: ['ownbrand'], instagramHashtags: ['ownbrand', 'refused'] }).returning();
  const report = async () => (await getMeta<InstagramWatchlistReport>(instagramWatchlistReportKey(project.id)))!.results;

  await ingestProject(project);
  assert.deepEqual((await report()).map(({ state }) => state), ['quota', 'quota'], 'the shared account is used up');
  await db.insert(instagramOwnedAccounts).values({ projectId: project.id, accountId: '789', username: 'ownbrand' });
  await ingestProject(project);
  assert.deepEqual(askedAs, ['789']);
  const [read, refused] = await report();
  assert.equal(read.state, 'ok');
  assert.match(refused.issue!, /all 30 hashtags/);
  await db.delete(projects).where(eq(projects.id, project.id));
});
