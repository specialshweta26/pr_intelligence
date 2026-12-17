import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'agilitas-emv-'));
before(() => { process.env.PGLITE_DIR = dir; delete process.env.DATABASE_URL; delete process.env.DEMO_MODE; });
after(() => rmSync(dir, { recursive: true, force: true }));

test('social views are valued at what the rupee ad accounts pay, once there is enough data', async () => {
  const { getDb } = await import('../lib/db');
  const { adAccounts, adDays, ads, projects } = await import('../lib/db/schema');
  const { socialCpm } = await import('../lib/emv');
  const db = await getDb();
  const [project] = await db.insert(projects).values({ name: 'Value test' }).returning();
  const spend = async (id: string, currency: string, amount: number, impressions: number) => {
    await db.insert(adAccounts).values({ accountId: id, projectId: project.id, handle: '1', name: id, currency, timezone: 'Asia/Kolkata' });
    await db.insert(ads).values({ adId: id, accountId: id, name: id, campaignId: id, campaign: id, adset: id });
    await db.insert(adDays).values({ adId: id, day: '2026-12-01', platform: 'instagram', spend: amount, impressions, clicks: 0, purchases: 0, value: 0 });
  };
  assert.deepEqual(await socialCpm(), { rate: 100, paid: false });
  await spend('dollars', 'USD', 9_000, 1_000_000);
  await spend('small', 'INR', 2_500, 50_000);
  assert.deepEqual(await socialCpm(), { rate: 100, paid: false });
  await spend('large', 'INR', 10_000, 200_000);
  assert.deepEqual(await socialCpm(), { rate: 50, paid: true });
});
