import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { eq } from 'drizzle-orm';

const dir = mkdtempSync(join(tmpdir(), 'agilitas-ads-'));
before(() => {
  Object.assign(process.env, { PGLITE_DIR: dir, META_ACCESS_TOKEN: 'fixture-only' });
  delete process.env.DATABASE_URL; delete process.env.DEMO_MODE;
});
after(() => rmSync(dir, { recursive: true, force: true }));

const handle = '70400000';
const now = new Date('2026-12-16T09:00:00Z');
const at = (hours: number) => new Date(now.getTime() + hours * 3_600_000);
const shift = (day: string, days: number) => new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10);
const sale = (count: number) => ['omni_purchase', 'purchase', 'offsite_conversion.fb_pixel_purchase'].map((action_type) => ({ action_type, value: String(count) }));

test('one sale under three names counts once', async () => {
  const { purchasesOf } = await import('../lib/instagram-ads');
  assert.equal(purchasesOf(sale(4)), 4);
  assert.equal(purchasesOf([{ action_type: 'offsite_conversion.fb_pixel_purchase', value: '2' }, { action_type: 'link_click', value: '90' }]), 2);
  assert.equal(purchasesOf(undefined), 0);
});

test('days are read again only while their figures can still change', async () => {
  const { dueDays } = await import('../lib/instagram-ads');
  const zone = 'Asia/Kolkata';
  const all = dueDays({}, zone, now);
  assert.deepEqual([all.length, all[0], all.at(-1)], [90, '2026-12-16', '2026-09-18']);
  const read = Object.fromEntries(all.map((day) => [day, now.toISOString()]));
  assert.deepEqual(dueDays(read, zone, at(1)), []);
  assert.deepEqual(dueDays(read, zone, at(1), true), ['2026-12-16', '2026-12-15', '2026-12-14']);
  assert.deepEqual(dueDays(read, zone, at(2)), ['2026-12-16', '2026-12-15', '2026-12-14']);
  assert.equal(dueDays(read, zone, at(24)).filter((day) => day !== '2026-12-17').length, 28);
  // 18:30 UTC is already the next day in India.
  assert.equal(dueDays({}, zone, new Date('2026-12-16T18:30:00Z'))[0], '2026-12-17');
});

test('ads are collected page by page, replaced as a whole, and compared fairly', async (t) => {
  const { getDb } = await import('../lib/db');
  const { adAccounts, adDays, ads, instagramOwnedAccounts, projects } = await import('../lib/db/schema');
  const { AdAccountError, adAccountChoices, adsReport, collectAds, setAdAccounts } = await import('../lib/instagram-ads');
  let mode: 'ok' | 'heavy' | 'limit' | 'second-page-fails' | 'gone' = 'heavy';
  const reachCalls: string[] = [];
  let ranges: { since: string; until: string }[] = [];
  const row = (ad: string, day: string, platform: string, spend: number, purchases: number) => ({ ad_id: ad, ad_name: `Ad ${ad}`, campaign_id: ad === '1' ? '11' : '22', campaign_name: `Campaign ${ad}`, adset_name: 'Set', date_start: day,
    publisher_platform: platform, spend: String(spend), impressions: '1000', inline_link_clicks: '10', ...(purchases ? { actions: sale(purchases), action_values: sale(purchases * 500) } : {}) });
  t.mock.method(globalThis, 'fetch', async (input: string | URL) => {
    const url = new URL(input);
    const path = url.pathname.replace('/v21.0/', '');
    if (path === 'me/adaccounts') return Response.json({ data: [{ id: 'act_3', name: 'Old brand ads', currency: 'INR', timezone_name: 'Asia/Kolkata' }, { id: 'act_1', name: 'Brand ads', currency: 'INR', timezone_name: 'Asia/Kolkata', insights: { data: [{ spend: '900' }] } }, { id: 'act_2', name: 'Dollar ads', currency: 'USD', timezone_name: 'UTC' }] });
    if (path === 'act_1/ads') return Response.json({ data: [{ id: '1', created_time: '2026-12-11T10:00:00+0530', effective_status: 'ACTIVE', creative: { instagram_permalink_url: 'https://www.instagram.com/p/abc/' } },
      { id: '2', created_time: '2026-10-01T10:00:00+0530', effective_status: 'PAUSED', preview_shareable_link: 'javascript:alert(1)' }] });
    if (path !== 'act_1/insights') return Response.json({ error: { code: 100 } }, { status: 400 });
    const range = JSON.parse(url.searchParams.get('time_range')!) as { since: string; until: string };
    const second = url.searchParams.get('after');
    if (!url.searchParams.has('time_increment')) {
      reachCalls.push(url.search);
      if (mode === 'limit') return Response.json({ error: { code: 17 } }, { status: 400 });
      const level = url.searchParams.get('level');
      return Response.json({ data: [level === 'ad' ? { ad_id: '1', reach: '50' } : level === 'campaign' ? { campaign_id: '11', reach: '60' } : { reach: '70' }] });
    }
    if (!second) ranges.push(range);
    if (mode === 'limit') return Response.json({ error: { code: 17 } }, { status: 400 });
    if (mode === 'heavy' && shift(range.since, 3) < range.until) return Response.json({ error: { code: 1 } }, { status: 500 });
    if (mode === 'second-page-fails' && second) return Response.json({ error: { code: 17 } }, { status: 400 });
    if (mode === 'gone') return Response.json({ data: [] });
    const days: string[] = [];
    for (let day = range.since; day <= range.until; day = shift(day, 1)) days.push(day);
    return second ? Response.json({ data: days.map((day) => row('2', day, 'facebook', 100, 0)) })
      : Response.json({ data: days.flatMap((day) => [row('1', day, 'instagram', day >= '2026-12-10' ? 200 : 100, 2), row('1', day, 'threads', 50, 0)]), paging: { next: 'https://graph.facebook.com/next', cursors: { after: 'b' } } });
  });
  const db = await getDb();
  const [project, other] = await db.insert(projects).values([{ name: 'Ads test', keywords: ['brand'] }, { name: 'Other brand', keywords: ['other'] }]).returning();
  await db.insert(instagramOwnedAccounts).values([{ projectId: project.id, accountId: handle, username: 'brand' }, { projectId: other.id, accountId: '70400001', username: 'other' }]);

  const refused = (code: string) => (error: unknown) => error instanceof AdAccountError && error.code === code;
  await assert.rejects(setAdAccounts(project.id, handle, ['act_1', 'act_99']), refused('access'));
  assert.deepEqual(await setAdAccounts(project.id, handle, ['act_1', 'act_3']), { added: 2, removed: 0 });
  await assert.rejects(setAdAccounts(project.id, handle, ['act_1', 'act_2']), refused('currency'));
  await assert.rejects(setAdAccounts(other.id, '70400001', ['act_1']), refused('used'));
  assert.equal((await db.select().from(adAccounts)).length, 2, 'a refused choice changes nothing');
  assert.deepEqual((await adAccountChoices(project.id, 'fixture-only')).accounts.map(({ id, spend, connected }) => [id, spend, connected]), [['act_1', 900, true], ['act_3', 0, true], ['act_2', 0, false]]);
  assert.deepEqual((await adAccountChoices(other.id, 'fixture-only')).accounts.filter(({ taken }) => taken).map(({ id }) => id), ['act_1', 'act_3']);
  assert.deepEqual(await setAdAccounts(project.id, handle, ['act_1']), { added: 0, removed: 1 });

  // Meta refuses a heavy week, so the reading continues with fewer days at a time and misses none.
  assert.deepEqual(await collectAds(project, { now }), { days: 90, issues: [] });
  assert.deepEqual(ranges.slice(0, 3), [{ since: '2026-12-10', until: '2026-12-16' }, { since: '2026-12-13', until: '2026-12-16' }, { since: '2026-12-09', until: '2026-12-12' }]);
  assert.equal((await db.select().from(adDays)).length, 270);
  const saved = new Map((await db.select().from(ads)).map((ad) => [ad.adId, ad]));
  assert.deepEqual([saved.get('1')?.url, saved.get('1')?.status, saved.get('2')?.url], ['https://www.instagram.com/p/abc/', 'ACTIVE', null]);

  const week = { start: '2026-12-10', end: '2026-12-16', previousStart: '2026-12-03' };
  const report = (await adsReport(project.id, week, {}, now))!;
  assert.deepEqual(report.totals, { spend: 7 * 350, impressions: 21_000, clicks: 210, purchases: 14, value: 7000 });
  assert.equal(report.rates.roas, 7000 / 2450);
  assert.equal(report.rates.costPerPurchase, 175);
  // Today is not over, so it counts in the total and stays out of the comparison.
  assert.deepEqual(report.days.filter(({ counting }) => counting).map(({ day }) => day), ['2026-12-16']);
  assert.equal(Math.round(report.change('spend')!), 40);
  assert.equal(Math.round(report.change('purchases')!), 0);
  assert.equal(report.previousRoas, 4);
  assert.deepEqual(report.platforms.map(({ id, spend }) => [id, spend]), [['instagram', 1400], ['facebook', 700], ['other', 350]]);
  for (const list of [report.platforms, report.campaigns, report.ads]) assert.equal(list.reduce((sum, { spend }) => sum + spend, 0), report.totals.spend);

  const filtered = (await adsReport(project.id, week, { platform: 'instagram', campaign: '11' }, now))!;
  assert.deepEqual([filtered.totals.spend, filtered.ads.length, filtered.campaigns.length, filtered.platforms.length], [1400, 1, 1, 2]);
  const day = (await adsReport(project.id, week, { day: '2026-12-12' }, now))!;
  assert.deepEqual([day.totals.spend, day.days.length, day.days[0].spend, day.change('spend')], [350, 7, 350, null], 'one day narrows the lists, not the chart');
  assert.equal(day.campaigns[0].accountId, 'act_1');
  assert.equal(await adsReport(other.id, week, {}, now), null);

  const { collectAdReach, savedAdReach } = await import('../lib/instagram-ad-reach');
  const period = { start: week.start, end: week.end };
  assert.deepEqual([(await savedAdReach(report.accounts, period, 'instagram', undefined, now)).pending, reachCalls.length], [true, 0]);
  await Promise.all([collectAdReach(project.id, period, 'instagram', now), collectAdReach(project.id, period, 'instagram', now)]);
  const reach = await savedAdReach(report.accounts, period, 'instagram', undefined, now);
  assert.deepEqual([reach.pending, reach.total, reach.ads, reach.campaigns, reach.platforms], [false, 70, { 1: 50 }, { 11: 60 }, { instagram: 70, facebook: 70, other: 70 }]);
  assert.equal(new Set(reachCalls).size, reachCalls.length, 'two pages share one request');
  assert.equal((await savedAdReach(report.accounts, period, 'instagram', '11', now)).total, 60);
  assert.equal((await savedAdReach(report.accounts, period, 'instagram', undefined, at(3))).pending, true);
  mode = 'limit';
  await collectAdReach(project.id, period, 'instagram', at(3));
  const limited = await savedAdReach(report.accounts, period, 'instagram', undefined, at(3));
  assert.deepEqual([limited.pending, limited.total], [false, 70], 'a failure keeps the older figures');
  assert.match(limited.issue!, /code 17/);

  // A failed reading keeps what was saved, and says so.
  for (mode of ['limit', 'second-page-fails'] as const) {
    ranges = [];
    const failed = await collectAds(project, { now: at(2), force: true });
    assert.deepEqual([failed.days, ranges.length, failed.issues.length], [0, 1, 1], mode);
    assert.equal((await db.select().from(adDays)).length, 270);
  }
  assert.match((await db.select().from(adAccounts))[0].issue!, /code 17/);

  // An ad that Meta drops from a day leaves no old figures behind.
  mode = 'gone';
  assert.equal((await collectAds(project, { now: at(2) })).days, 3);
  assert.equal((await db.select().from(adDays).where(eq(adDays.day, '2026-12-16'))).length, 0);
  assert.equal((await adsReport(project.id, week, {}, at(2)))!.days.every(({ read }) => read), true);

  await setAdAccounts(other.id, '70400001', []);
  assert.equal((await db.select().from(adAccounts)).length, 1, 'another brand cannot disconnect it');
  await setAdAccounts(project.id, handle, []);
  assert.deepEqual([(await db.select().from(ads)).length, (await db.select().from(adDays)).length], [0, 0]);
});
