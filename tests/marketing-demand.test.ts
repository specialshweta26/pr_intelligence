import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { matchSearch, talkOf, talkParams } from '../lib/marketing/demand';

const dir = mkdtempSync(join(tmpdir(), 'agilitas-demand-'));
process.env.PGLITE_DIR = dir; delete process.env.DATABASE_URL; delete process.env.DEMO_MODE;
after(() => rmSync(dir, { recursive: true, force: true }));

test('a mention counts once, whatever number of colours the product has, and equals the posts behind its link', async () => {
  const [{ getDb }, schema, { scopedContext }, { getIntelligenceEvidence }, { intelligenceScope }] = await Promise.all([import('../lib/db'), import('../lib/db/schema'), import('../lib/intelligence-context'), import('../lib/intelligence-query'), import('../lib/intelligence-scope')]);
  const db = await getDb();
  const [project] = await db.insert(schema.projects).values({ name: 'Synthetic' }).returning();
  const now = new Date();
  const at = (days: number) => new Date(now.getTime() - days * 86_400_000);
  const row = (id: string, source: string, content: string, days: number): typeof schema.mentions.$inferInsert => ({ projectId: project.id, source, externalId: id, kind: 'post', url: `https://example.com/${id}`, content, publishedAt: at(days), fetchedAt: at(1) });
  await db.insert(schema.mentions).values([row('1', 'instagram', 'My made up RUNNER is here', 2), row('2', 'instagram', 'made up runner', 3), row('3', 'youtube', 'Made Up Runner review', 4), row('4', 'instagram', 'something else', 2), row('5', 'instagram', 'made up runner', 40)]);
  const talk = (await talkOf(project.id, [...Array(11).fill('Made Up Runner'), 'Cap'], now));
  assert.deepEqual([...talk.keys()], ['Made Up Runner'], 'a short name is not counted');
  const { now: total, before, by } = talk.get('Made Up Runner')!;
  assert.deepEqual([total, before], [3, null], 'collecting began after the earlier days, so they are not compared');
  assert.deepEqual(by, [{ kind: 'post', platform: 'instagram', count: 2 }, { kind: 'video', platform: 'youtube', count: 1 }]);
  const behind = async (more = {}) => (await getIntelligenceEvidence(await scopedContext(project, intelligenceScope({ ...talkParams(project.id, now), q: 'Made Up Runner', ...more }), true), { page: 1 })).total;
  assert.deepEqual([await behind(), await behind({ kind: 'post', source: 'instagram' }), await behind({ kind: 'video', source: 'youtube' })], [3, 2, 1]);
});

test('pages and searches are matched to the right product', () => {
  const figures = (clicks: number) => ({ now: { clicks, impressions: clicks * 10, position: 2 }, before: { clicks: 0, impressions: 0, position: null } });
  const page = (path: string, clicks = 1) => ({ key: `https://shop.example/${path}`, ...figures(clicks) });
  const found = matchSearch(['Seam Ten', 'Seam Ten Signature', 'Seam Ten Signature', 'Tank'], [page('products/seam-ten-signature-red', 5), page('products/seam-ten-signature-red?variant=1', 2), page('products/seam-ten-og'), page('products/seam-tennis'), page('products/tank-black'),
    page('collections/seam-ten-signature'), page('collections/mens-seam-ten'), page('collections/seam'), page('collections/all/products/seam-ten-blue'), { key: '(other)', ...figures(1) }], [{ query: 'seam ten signature price', ...figures(4) }, { query: 'seam ten', ...figures(9) }]);
  const paths = (list: { url: string }[]) => list.map(({ url }) => url.replace('https://shop.example/', ''));
  const signature = found.get('Seam Ten Signature')!;
  assert.deepEqual(paths(signature.products), ['products/seam-ten-signature-red', 'products/seam-ten-signature-red?variant=1']);
  assert.deepEqual(paths(signature.collections), ['collections/seam-ten-signature', 'collections/mens-seam-ten']);
  assert.deepEqual([signature.searches.count, signature.searches.now.clicks], [1, 4]);
  assert.deepEqual(paths(found.get('Seam Ten')!.products), ['products/seam-ten-og', 'collections/all/products/seam-ten-blue']);
  assert.deepEqual([found.get('Seam Ten')!.searches.count, found.has('Tank')], [2, false], 'one plain word matches too much');
});
