import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'agilitas-daily-'));
before(() => { process.env.PGLITE_DIR = dir; delete process.env.DATABASE_URL; delete process.env.DEMO_MODE; });
after(() => rmSync(dir, { recursive: true, force: true }));

test('a brand is due once a day from 07:00 IST', async () => {
  const { refreshDue } = await import('../lib/daily-refresh');
  const at = (time: string) => new Date(`2026-12-17T${time}:00+05:30`);
  assert.equal(refreshDue(at('06:59'), null, null), false);
  assert.equal(refreshDue(at('07:00'), null, null), true);
  assert.equal(refreshDue(at('23:30'), at('06:00').toISOString(), null), true);
  assert.equal(refreshDue(at('23:30'), at('10:56').toISOString(), null), false);
  assert.equal(refreshDue(at('08:00'), null, at('07:00').toISOString()), false);
  assert.equal(refreshDue(at('09:00'), null, at('07:00').toISOString()), true);
});

test('every shown brand is refreshed once, and a failure does not stop the next', async () => {
  const { getDb, setMeta } = await import('../lib/db');
  const { projects } = await import('../lib/db/schema');
  const { refreshDueBrands } = await import('../lib/daily-refresh');
  const { fullRefreshKey } = await import('../lib/pipeline');
  const db = await getDb();
  const [a, b] = await db.insert(projects).values([{ name: 'A' }, { name: 'B' }]).returning();
  let now = new Date('2026-12-17T08:00:00+05:30');
  const asked: number[] = [];
  const run = async (id: number) => {
    asked.push(id);
    if (id === a.id) throw new Error('offline');
    await setMeta(fullRefreshKey(id), now.toISOString());
    return { skipped: false };
  };
  // The example project that Agilitas Brand Intelligence creates is hidden, so it is not read.
  assert.deepEqual(await refreshDueBrands(run, () => now), ['B']);
  assert.deepEqual(asked, [a.id, b.id]);
  assert.deepEqual(await refreshDueBrands(run, () => now), []);
  now = new Date('2026-12-17T10:00:00+05:30');
  await refreshDueBrands(run, () => now);
  assert.deepEqual(asked, [a.id, b.id, a.id]);
  now = new Date('2026-12-18T07:00:00+05:30');
  assert.deepEqual(await refreshDueBrands(run, () => now), ['B']);
});

test('scheduled reports are created once a day, and tried again after a failure', async () => {
  const { createDueReports } = await import('../lib/daily-refresh');
  let failed = 1, runs = 0;
  const run = async () => { runs++; return { generated: 1 - failed, failed }; };
  const at = (time: string) => () => new Date(`2026-12-17T${time}:00+05:30`);
  assert.equal(await createDueReports(run, at('06:30')), null);
  assert.deepEqual(await createDueReports(run, at('07:10')), { generated: 0, failed: 1 });
  assert.equal(await createDueReports(run, at('07:25')), null);
  failed = 0;
  assert.deepEqual(await createDueReports(run, at('09:15')), { generated: 1, failed: 0 });
  assert.equal(await createDueReports(run, at('18:00')), null);
  assert.equal(runs, 2);
});

test('hashtags are checked every three hours, and not while the brand is being refreshed', async () => {
  const { getDb, setMeta } = await import('../lib/db');
  const { projects } = await import('../lib/db/schema');
  const { checkHashtags } = await import('../lib/daily-refresh');
  const { instagramWatchlistReportKey } = await import('../lib/instagram-watchlist');
  const [tags] = await (await getDb()).insert(projects).values([{ name: 'Tags' }, { name: 'Files', mode: 'upload' }]).returning();
  const start = Date.now();
  const asked: string[] = [];
  const check = async (hours: number) => {
    asked.length = 0;
    await checkHashtags(async ({ name }) => { asked.push(name); if (name === 'A') throw new Error('offline'); return { inserted: 1 }; }, () => new Date(start + hours * 3_600_000));
    return asked.filter((name) => ['Tags', 'Files'].includes(name));
  };
  await setMeta(instagramWatchlistReportKey(tags.id), { at: new Date(start - 3_600_000).toISOString(), results: [] });
  assert.deepEqual(await check(0), []);
  await setMeta(`pipeline_lock_p${tags.id}`, new Date().toISOString());
  assert.deepEqual(await check(2), []);
  await setMeta(`pipeline_lock_p${tags.id}`, null);
  assert.deepEqual(await check(2), ['Tags']);
  assert.deepEqual(await check(4), []);
  assert.deepEqual(await check(5), ['Tags']);
});
