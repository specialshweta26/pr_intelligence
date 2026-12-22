'use server';

import { eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import type { Result } from '@/app/youtube/actions';
import { getDb } from '@/lib/db';
import { searchDays, searchProperties, searchTerms } from '@/lib/db/schema';
import { queueEnabled, wakeSearch } from '@/lib/queue';
import { adminUser, editorOf } from '@/lib/youtube/access';
import { keyAccounts, parseKey, readableProperties, saveKey, SearchConsoleError } from '@/lib/search-console/api';
import { productLine } from '@/lib/search-console/classify';
import { collectProperty, reclassify } from '@/lib/search-console/collect';
import { propertyOf } from '@/lib/search-console/report';

const refused: Result = { ok: false, msg: 'Only an admin or the brand’s owner can do this.' };
const text = (form: FormData, name: string, max = 300) => String(form.get(name) ?? '').trim().slice(0, max);
const words = (form: FormData, name: string, split = /[\n,]+/) => [...new Set(text(form, name, 8000).split(split).map((word) => word.trim().slice(0, 200)).filter(Boolean))].slice(0, 200);
const done = (msg: string): Result => { revalidatePath('/search', 'layout'); return { ok: true, msg }; };

/** Whether the account can read the site, in words. */
async function access(account: string, property: string): Promise<Result> {
  if (!(await keyAccounts()).includes(account)) return { ok: true, msg: `Saved. Next, add the key file of ${account}.` };
  try {
    const sites = await readableProperties(account);
    if (sites.includes(property)) return { ok: true, msg: 'Connected. The first reading goes back up to 16 months and can take a while; the newest days come first.' };
    return { ok: false, msg: `Saved, but ${account} cannot read ${property}. In Search Console, open Settings → Users and permissions and add it.${sites.length ? ` It can read: ${sites.join(', ')}.` : ''}` };
  } catch (error) {
    return { ok: false, msg: `Saved, but the check failed. ${error instanceof SearchConsoleError ? error.message : 'Try again.'}` };
  }
}

export async function saveProperty(_prev: Result, form: FormData): Promise<Result> {
  const editor = await editorOf(Number(form.get('projectId')));
  if (!editor) return refused;
  const projectId = editor.project.id;
  let property = text(form, 'property');
  if (/^https?:\/\//i.test(property)) { try { property = new URL(property).href; } catch { property = ''; } } else property = property.toLowerCase();
  if (!/^sc-domain:[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(property) && !/^https?:\/\/\S+\/$/.test(property)) return { ok: false, msg: 'Write the property as Search Console shows it: sc-domain:example.com or https://www.example.com/' };
  const account = text(form, 'account').toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.gserviceaccount\.com$/.test(account)) return { ok: false, msg: 'The service account ends in .gserviceaccount.com' };
  const set = { property, account, active: form.get('active') === 'on', brandTerms: words(form, 'brandTerms'), peopleTerms: words(form, 'peopleTerms'), competitorTerms: words(form, 'competitorTerms'),
    productTerms: words(form, 'productTerms', /\n+/).filter((line) => productLine(line)[1].length), excludeTerms: words(form, 'excludeTerms') };
  const db = await getDb();
  const before = await propertyOf(projectId);
  const [holder] = await db.select({ id: searchProperties.projectId }).from(searchProperties).where(eq(searchProperties.property, property));
  if (holder && holder.id !== projectId) return { ok: false, msg: 'Another brand already uses this property.' };
  const moved = before && before.property !== property;
  if (moved && form.get('replace') !== 'on') return { ok: false, msg: `The figures of ${before.property} will be deleted. Tick “Replace the property” and save again.` };
  await db.transaction(async (tx) => {
    const fresh = moved ? { days: {}, firstDay: null, finalDay: null } : {};
    await tx.insert(searchProperties).values({ projectId, ...set }).onConflictDoUpdate({ target: searchProperties.projectId, set: { ...set, ...fresh, issue: null, readAt: null } });
    if (moved) { await tx.delete(searchDays).where(eq(searchDays.projectId, projectId)); await tx.delete(searchTerms).where(eq(searchTerms.projectId, projectId)); }
  });
  const changed = moved || !before ? 0 : await reclassify((await propertyOf(projectId))!);
  const result = await access(account, property);
  if (result.ok) await wakeSearch();
  revalidatePath('/search', 'layout');
  return changed ? { ...result, msg: `${result.msg} ${changed.toLocaleString('en-IN')} searches were sorted again.` } : result;
}

export async function addKey(_prev: Result, form: FormData): Promise<Result> {
  if (!await adminUser()) return { ok: false, msg: 'Admins only.' };
  const file = form.get('key');
  if (!(file instanceof File) || !file.size || file.size > 20_000) return { ok: false, msg: 'Choose the JSON key file from Google Cloud.' };
  const parsed = parseKey(await file.text());
  if (!parsed) return { ok: false, msg: 'This is not a service account key file.' };
  await saveKey(parsed);
  await (await getDb()).update(searchProperties).set({ issue: null, readAt: null }).where(eq(searchProperties.account, parsed.account));
  try {
    const sites = await readableProperties(parsed.account);
    await wakeSearch();
    return done(`Key saved, encrypted. ${parsed.account} can read ${sites.length ? sites.join(', ') : 'no site yet: add it as a user in Search Console'}.`);
  } catch (error) {
    revalidatePath('/search', 'layout');
    return { ok: false, msg: `Key saved, but Google refused it. ${error instanceof SearchConsoleError ? error.message : 'Try again.'}` };
  }
}

export async function readNow(_prev: Result, form: FormData): Promise<Result> {
  const editor = await editorOf(Number(form.get('projectId')));
  if (!editor) return refused;
  const property = await propertyOf(editor.project.id);
  if (!property) return { ok: false, msg: 'Connect a property first.' };
  if (queueEnabled()) {
    await (await getDb()).update(searchProperties).set({ readAt: null }).where(eq(searchProperties.projectId, property.projectId));
    await wakeSearch();
    return done('Asked the worker to read Search Console now.');
  }
  const { read, issue } = await collectProperty(property, { budgetMs: 45_000 });
  return issue ? { ok: false, msg: issue } : done(`Read ${read} days.`);
}
