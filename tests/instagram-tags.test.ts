import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'agilitas-tags-'));
before(() => {
  Object.assign(process.env, { PGLITE_DIR: dir, META_ACCESS_TOKEN: 'fixture-only' });
  delete process.env.DATABASE_URL; delete process.env.DEMO_MODE;
});
after(() => rmSync(dir, { recursive: true, force: true }));

const account = '70400000';
const now = new Date('2026-12-16T09:00:00Z');
const ago = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
const range = { from: ago(90), to: ago(-1) };

test('tagged posts resume where Meta stopped, and equal their evidence list', async (t) => {
  const { getDb } = await import('../lib/db');
  const { instagramOwnedAccounts, projects } = await import('../lib/db/schema');
  const { collectTaggedPosts } = await import('../lib/instagram-tags');
  const { instagramTagged } = await import('../lib/instagram-report');
  const { getIntelligenceEvidence } = await import('../lib/intelligence-query');
  const { intelligenceScope } = await import('../lib/intelligence-scope');
  const pages: Record<string, { data: object[]; next?: string }> = {
    '': { next: 'b', data: [{ id: '1001', username: 'runner', caption: 'Great shoes', timestamp: ago(1), permalink: 'https://www.instagram.com/p/a/', media_type: 'IMAGE', like_count: 9, comments_count: 2 },
      { id: '1002', username: 'Brand', caption: 'Our own', timestamp: ago(1) }] },
    b: { next: 'c', data: [{ id: '1003', username: 'runner', timestamp: ago(3), comments_count: 1 }] },
    c: { data: [{ id: '1004', username: 'walker', caption: 'Hello', timestamp: ago(5), like_count: 4 }, { id: '1005', username: 'old', caption: 'Old', timestamp: ago(400) }] },
  };
  let broken = true;
  const asked: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string | URL) => {
    const url = new URL(input);
    assert.ok(url.pathname.endsWith(`/${account}/tags`));
    const at = url.searchParams.get('after') ?? '';
    asked.push(`${at}:${url.searchParams.get('limit')}`);
    if (at === 'c' && broken) return Response.json({ error: { code: 1, message: 'Please reduce the amount of data' } }, { status: 500 });
    return Response.json({ data: pages[at].data, paging: pages[at].next ? { next: 'more', cursors: { after: pages[at].next } } : {} });
  });
  const db = await getDb();
  const [project] = await db.insert(projects).values({ name: 'Tags test', keywords: ['brand'] }).returning();
  await db.insert(instagramOwnedAccounts).values({ projectId: project.id, accountId: account, username: 'brand' });

  const first = await collectTaggedPosts(project, account, 'x', { username: 'brand', now });
  assert.deepEqual([first.complete, first.after, first.issue], [false, 'c', 'Meta HTTP 500 / code 1']);
  assert.deepEqual(asked, [':10', 'b:10', 'c:10', 'c:5', 'c:2']);
  broken = false;
  const second = await collectTaggedPosts(project, account, 'x', { username: 'brand', now });
  assert.deepEqual([second.complete, second.after, second.issue], [true, undefined, undefined]);

  const tagged = await instagramTagged(project, account, range);
  // The brand's own post and the one older than 90 days are left out. A post without a caption counts.
  assert.deepEqual(tagged.posts.map(({ author, caption, likes, comments, engagement }) => [author, caption, likes, comments, engagement]),
    [['runner', 'Great shoes', 9, 2, 11], ['runner', null, undefined, 1, 1], ['walker', 'Hello', 4, undefined, 4]]);
  assert.deepEqual([tagged.likes, tagged.comments, tagged.hiddenLikes, tagged.people.length], [13, 3, 1, 2]);
  assert.deepEqual(tagged.foundBy, { tag: 3, mention: 0, hashtag: 0 });
  const evidence = (params: Record<string, string>) => getIntelligenceEvidence({ project, instagramAccounts: [account], homeAccounts: [],
    scope: { ...intelligenceScope({ kind: 'audience', market: 'all', account, ...params }), ...range, start: '2026-09-17', end: '2026-12-16' } } as unknown as Parameters<typeof getIntelligenceEvidence>[0], { page: 1 });
  const all = await evidence({ interaction: 'tag' });
  assert.equal(all.total, 3);
  assert.equal(all.rows[0].url, 'https://www.instagram.com/p/a/');
  assert.equal((await evidence({ interaction: 'tag', author: 'runner' })).total, 2);
  assert.equal((await evidence({ interaction: 'comments' })).total, 0);
});

test('the brand’s own replies saved before Meta shared names are removed on refresh', async (t) => {
  const { getDb } = await import('../lib/db');
  const { instagramAudienceItems, instagramOwnedAccounts, projects } = await import('../lib/db/schema');
  const { refreshInstagramAudience } = await import('../lib/instagram-audience');
  const { eq } = await import('drizzle-orm');
  const owned = '70500000';
  let named = false;
  const timestamp = new Date().toISOString();
  t.mock.method(globalThis, 'fetch', async (input: string | URL) => {
    const path = new URL(input).pathname.replace('/v21.0/', '');
    if (path === owned) return Response.json({ id: owned, username: 'brand' });
    if (path === `${owned}/media`) return Response.json({ data: [{ id: '90500000', media_type: 'IMAGE' }] });
    if (path === '90500000/comments') return Response.json({ data: [{ id: '1', text: 'Love these', timestamp, ...(named && { username: 'fan' }),
      replies: { data: [{ id: '2', text: 'Thank you!', timestamp, ...(named && { username: 'brand' }) }] } }] });
    return Response.json({ data: [] });
  });
  const db = await getDb();
  const [project] = await db.insert(projects).values({ name: 'Replies test', keywords: ['brand'] }).returning();
  await db.insert(instagramOwnedAccounts).values({ projectId: project.id, accountId: owned, username: 'brand' });
  const saved = () => db.select({ body: instagramAudienceItems.body, author: instagramAudienceItems.author }).from(instagramAudienceItems).where(eq(instagramAudienceItems.projectId, project.id));
  await refreshInstagramAudience(project, owned);
  assert.equal((await saved()).length, 2);
  named = true;
  await refreshInstagramAudience(project, owned);
  assert.deepEqual(await saved(), [{ body: 'Love these', author: 'fan' }]);
});

test('a tagged post shows whether its caption also names the handle or the brand', async () => {
  const { tagSignalsOf } = await import('../lib/instagram-tag-signals');
  const found = (caption: string | null, handle: string | null = 'one8globalstore') => tagSignalsOf(caption, handle, 'one8 PR Intelligence').slice(1);
  assert.deepEqual(found(null), []);
  assert.deepEqual(found('A city built of gold #jaisalmer'), []);
  // Meta returns "@one8globalstore" without the @.
  assert.deepEqual(found('Unboxing One8globalstore. #cricket'), ['mention']);
  assert.deepEqual(found('With @one8globalstore'), ['mention']);
  assert.deepEqual(found('#one8globalstore'), ['hashtag']);
  assert.deepEqual(found('one8globalstore.fans and my_one8globalstore'), []);
  assert.deepEqual(found('one8world #One8Shoes'), ['hashtag']);
  assert.deepEqual(found('one8 shoes', 'one8'), []);
  assert.deepEqual(tagSignalsOf('from hoka_ind', 'hoka_ind', 'Hoka'), ['tag', 'mention']);
});

test('follower counts are read once a week, and stay empty when Meta does not share them', async (t) => {
  const { getDb } = await import('../lib/db');
  const { projects } = await import('../lib/db/schema');
  const { saveInstagramAudienceItems } = await import('../lib/instagram-audience');
  const { collectTaggerProfiles } = await import('../lib/instagram-profiles');
  const { instagramTagged } = await import('../lib/instagram-report');
  const handle = '70600000';
  const [project] = await (await getDb()).insert(projects).values({ name: 'Profiles test', keywords: ['brand'] }).returning();
  await saveInstagramAudienceItems(project.id, handle, [['1', 'Creator.One'], ['2', 'private_person'], ['3', 'bad){id}'], ['4', 'Creator.One'], ['5', 'flaky']]
    .map(([id, author], index) => ({ id, author, source: 'tag' as const, text: 'Hi', timestamp: ago(index + 1) })), now);
  let limited = true;
  const asked: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string | URL) => {
    const name = /username\((.*?)\)/.exec(new URL(input).searchParams.get('fields')!)![1];
    asked.push(name);
    if (name === 'private_person') return Response.json({ error: { code: 110 } }, { status: 400 });
    if (name === 'flaky' && limited) return Response.json({ error: { code: 4 } }, { status: 400 });
    return Response.json({ business_discovery: { followers_count: 1200, follows_count: 0, media_count: 35 } });
  });
  assert.deepEqual(await collectTaggerProfiles(project, handle, 'x', { now }), { read: 1, notShared: 1, issue: 'Meta HTTP 400 / code 4' });
  assert.deepEqual(asked, ['creator.one', 'private_person', 'flaky']);
  const { posts } = await instagramTagged(project, handle, range);
  assert.equal(posts.length, 5);
  assert.deepEqual(posts.map(({ author, followers, following, authorPosts }) => [author, followers, following, authorPosts]).slice(0, 2),
    [['Creator.One', 1200, 0, 35], ['private_person', null, null, null]]);
  limited = false; asked.length = 0;
  await collectTaggerProfiles(project, handle, 'x', { now });
  assert.deepEqual(asked, ['flaky']);
  asked.length = 0;
  await collectTaggerProfiles(project, handle, 'x', { now: new Date(now.getTime() + 8 * 86_400_000) });
  assert.equal(asked.length, 3);
});
