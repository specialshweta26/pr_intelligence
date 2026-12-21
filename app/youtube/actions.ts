'use server';

import { and, eq, gt, inArray, lt } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { getDb } from '@/lib/db';
import {
  youtubeBrandChannels, youtubeBrandSettings, youtubeBrandVideos, youtubeCollectionWindows, youtubeKeywordGroups, youtubeVideos,
} from '@/lib/db/schema';
import { hydrateConnectorCredentials } from '@/lib/pipeline';
import { wakeYoutube } from '@/lib/queue';
import { adminUser, audit, editorOf } from '@/lib/youtube/access';
import { YoutubeError } from '@/lib/youtube/api';
import { readChannel, rejudge, syncMentions, WORK } from '@/lib/youtube/collect';
import { collectNow, estimateBackfill, recheckDays, startBackfill, updateWaiting } from '@/lib/youtube/jobs';
import { ABROAD, classify, correctChannelCountry, correction, correctVideoMarket, geoRules, saveGeoRules } from '@/lib/youtube/enrich';
import { cleanRules, HOME, nameOf, rulesVersion, words, type CountryRule } from '@/lib/youtube/geography';
import { QuotaError } from '@/lib/youtube/quota';
import { CATEGORIES, type Category } from '@/lib/youtube/relevance';
import { backfillDaysLeft } from '@/lib/youtube/report';
import { saveYoutubeSettings, youtubeSettings, type WorkKind } from '@/lib/youtube/settings';
import { addDays, dayStart, istDay } from '@/lib/youtube/windows';

export type Result = { ok: boolean; msg: string };
const refused: Result = { ok: false, msg: 'Only an admin or the brand’s owner can do this.' };
const text = (form: FormData, name: string, max = 200) => String(form.get(name) ?? '').trim().slice(0, max);
const list = (form: FormData, name: string, max = 60) => [...new Set(text(form, name, 6000).split(/[\n,]+/).map((term) => term.trim().slice(0, 80)).filter(Boolean))].slice(0, max);
const projectOf = (form: FormData) => Number(form.get('projectId'));
const done = (msg: string): Result => { revalidatePath('/youtube', 'layout'); return { ok: true, msg }; };
const isDay = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(dayStart(day).getTime());

export async function saveEngine(_prev: Result, form: FormData): Promise<Result> {
  const user = await adminUser();
  if (!user) return { ok: false, msg: 'Admins only.' };
  const before = await youtubeSettings();
  const approved = form.get('derivedAnalysisApproved') === 'on';
  const next = await saveYoutubeSettings({
    enabled: form.get('enabled') === 'on', searchesPerDay: Number(form.get('searchesPerDay')), unitsPerDay: Number(form.get('unitsPerDay')), reservedSearches: Number(form.get('reservedSearches')),
    schedule: list(form, 'schedule'), order: list(form, 'order') as WorkKind[], splitAfterPages: Number(form.get('splitAfterPages')), minWindowHours: Number(form.get('minWindowHours')), maxPages: Number(form.get('maxPages')),
    termsPerSearch: Number(form.get('termsPerSearch')), lateHours: Number(form.get('lateHours')), commentDays: Number(form.get('commentDays')), derivedAnalysisApproved: approved,
  });
  const changed = Object.entries(next).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(before[key as keyof typeof before])).map(([key, value]) => `${key}: ${JSON.stringify(value)}`);
  await audit(user.id, null, 'Engine settings', changed.join(', ') || 'nothing changed');
  // Work stopped by the budget looks again at once when the budget grows.
  if (next.searchesPerDay > before.searchesPerDay || next.unitsPerDay > before.unitsPerDay) await (await getDb()).update(youtubeCollectionWindows).set({ nextTryAt: new Date() }).where(eq(youtubeCollectionWindows.status, 'quota'));
  if (next.enabled) await wakeYoutube();
  return done(changed.length ? 'Saved.' : 'Nothing changed.');
}

export async function saveBrand(_prev: Result, form: FormData): Promise<Result> {
  const editor = await editorOf(projectOf(form));
  if (!editor) return refused;
  const code = (name: string, pattern: RegExp) => pattern.test(text(form, name)) ? text(form, name) : null;
  const row = {
    active: form.get('active') === 'on', priority: Math.min(100, Math.max(0, Math.round(Number(form.get('priority')) || 0))), excludeTerms: list(form, 'excludeTerms'), contextTerms: list(form, 'contextTerms'),
    targetCountries: list(form, 'targetCountries', 5).map((c) => c.toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c)), worldwide: (['off', 'daily', 'backfill'] as const).find((value) => value === form.get('worldwide')) ?? 'daily',
    relevanceLanguage: code('relevanceLanguage', /^[a-z]{2}$/), comments: form.get('comments') === 'on', updatedAt: new Date(),
  };
  await (await getDb()).insert(youtubeBrandSettings).values({ projectId: editor.project.id, ...row }).onConflictDoUpdate({ target: youtubeBrandSettings.projectId, set: row });
  const checked = await rejudge(editor.project.id);
  await updateWaiting(editor.project.id);
  await audit(editor.user.id, editor.project.id, 'Brand settings', JSON.stringify(row));
  if (row.active) await wakeYoutube();
  return done(`Saved. ${checked ? `${checked} stored videos checked against the new rules.` : ''}`);
}

export async function saveGroup(_prev: Result, form: FormData): Promise<Result> {
  const editor = await editorOf(projectOf(form));
  if (!editor) return refused;
  const db = await getDb();
  const id = Number(form.get('id')) || 0;
  const own = and(eq(youtubeKeywordGroups.id, id), eq(youtubeKeywordGroups.projectId, editor.project.id));
  if (form.get('intent') === 'delete') {
    await db.delete(youtubeKeywordGroups).where(own);
    await audit(editor.user.id, editor.project.id, 'Keyword group deleted', text(form, 'name'));
    await rejudge(editor.project.id);
    await updateWaiting(editor.project.id);
    return done('Group deleted. Its videos were checked again.');
  }
  const row = { name: text(form, 'name', 80), kind: text(form, 'kind', 20) || 'custom', terms: list(form, 'terms', 100), excludeTerms: list(form, 'excludeTerms'),
    priority: Math.min(100, Math.max(0, Math.round(Number(form.get('priority')) || 0))), active: form.get('active') === 'on' };
  if (!row.name || !row.terms.length) return { ok: false, msg: 'A group needs a name and at least one term.' };
  if (id) await db.update(youtubeKeywordGroups).set(row).where(own);
  else await db.insert(youtubeKeywordGroups).values({ projectId: editor.project.id, ...row });
  await audit(editor.user.id, editor.project.id, id ? 'Keyword group changed' : 'Keyword group added', `${row.name}: ${row.terms.join(', ')}`);
  await rejudge(editor.project.id);
  await updateWaiting(editor.project.id);
  return done('Saved. New and waiting searches use these words. Start the backfill again to search the days already read with them.');
}

export async function saveChannel(_prev: Result, form: FormData): Promise<Result> {
  const editor = await editorOf(projectOf(form));
  if (!editor) return refused;
  const db = await getDb();
  let channelId = text(form, 'channelId', 40);
  const given = text(form, 'channel', 200);
  if (!channelId) {
    const id = given.match(/\b(UC[\w-]{22})\b/)?.[1];
    const handle = given.match(/@([\w.-]{3,40})/)?.[0];
    if (!id && !handle) return { ok: false, msg: 'Enter a channel ID (UC…), an @handle or a channel link.' };
    try {
      await hydrateConnectorCredentials();
      const channel = await readChannel(id ? { id } : { handle: handle! }, WORK.daily);
      if (!channel) return { ok: false, msg: 'YouTube has no such channel.' };
      channelId = channel.channelId;
    } catch (error) {
      if (error instanceof QuotaError || error instanceof YoutubeError) return { ok: false, msg: error.message };
      throw error;
    }
  }
  const status = ['active', 'suggested', 'rejected', 'inactive'].includes(text(form, 'status')) ? text(form, 'status') : 'active';
  const row = { role: text(form, 'role', 20) || 'creator', status, priority: Math.min(100, Math.max(0, Math.round(Number(form.get('priority')) || 50))) };
  await db.insert(youtubeBrandChannels).values({ projectId: editor.project.id, channelId, ...row }).onConflictDoUpdate({ target: [youtubeBrandChannels.projectId, youtubeBrandChannels.channelId], set: row });
  await audit(editor.user.id, editor.project.id, `Channel ${status}`, `${channelId} as ${row.role}`);
  await rejudge(editor.project.id);
  return done(status === 'active' ? 'Watching this channel. Its uploads are read at the next collection.' : 'Saved.');
}

export async function runJob(_prev: Result, form: FormData): Promise<Result> {
  const editor = await editorOf(projectOf(form));
  if (!editor) return refused;
  const db = await getDb();
  const id = editor.project.id;
  const intent = text(form, 'intent');
  const [brand] = await db.select().from(youtubeBrandSettings).where(eq(youtubeBrandSettings.projectId, id));
  if (!brand) return { ok: false, msg: 'Save the brand’s YouTube settings first.' };
  let msg = 'Done.';
  if (intent === 'backfill') {
    const days = Number(form.get('days'));
    if (!Number.isInteger(days) || days < 1 || days > 365) return { ok: false, msg: 'Choose between 1 and 365 days.' };
    const { windows, alreadyThere } = await startBackfill(id, days);
    msg = windows ? `${windows} searches added${alreadyThere ? `; ${alreadyThere} were already there` : ''}.` : alreadyThere ? 'Every one of those days is already searched or waiting.' : 'This brand has no active keyword group to search.';
  } else if (intent === 'estimate') {
    const days = Number(form.get('days'));
    if (!Number.isInteger(days) || days < 1 || days > 365) return { ok: false, msg: 'Choose between 1 and 365 days.' };
    const [cost, settings] = await Promise.all([estimateBackfill(id, days), youtubeSettings()]);
    if (!cost.searches) return { ok: true, msg: 'Nothing left to search for those days.' };
    const left = backfillDaysLeft(cost.searches, settings, cost.calls / cost.searches);
    return { ok: true, msg: `About ${cost.calls} search calls for ${cost.searches} searches, and ${cost.units - cost.calls} units to read the videos. ${left === null ? 'The reserve leaves no searches for a backfill.' : `At today’s limits, about ${left} ${left === 1 ? 'day' : 'days'} if no other brand is waiting.`} Nothing was started.` };
  } else if (intent === 'pause' || intent === 'resume') {
    await db.update(youtubeBrandSettings).set({ backfillPaused: intent === 'pause' }).where(eq(youtubeBrandSettings.projectId, id));
    msg = intent === 'pause' ? 'Backfill paused. The scheduled collection goes on.' : 'Backfill resumed where it stopped.';
  } else if (intent === 'collect') {
    const job = await collectNow(id, 'manual');
    msg = job ? `${job.windows} searches and channel reads added.` : 'This brand has nothing to search yet.';
  } else if (intent === 'recheck') {
    const start = text(form, 'start'), end = text(form, 'end') || start;
    if (!isDay(start) || !isDay(end) || start > end || end > istDay(new Date())) return { ok: false, msg: 'Choose a start and end date that are not in the future.' };
    const days: string[] = [];
    for (let day = end; day >= start && days.length <= 90; day = addDays(day, -1)) days.push(day);
    if (days.length > 90) return { ok: false, msg: 'Recheck at most 90 days at a time.' };
    const job = await recheckDays(id, days, days.length === 1 ? `Recheck of ${start}` : `Recheck of ${start} to ${end}`);
    msg = job ? `${job.windows} searches added.` : 'This brand has no active keyword group to search.';
  } else if (intent === 'retry') {
    const day = text(form, 'day');
    const failed = await db.update(youtubeCollectionWindows).set({ status: 'pending', attempts: 0, error: null, nextTryAt: null })
      .where(and(eq(youtubeCollectionWindows.projectId, id), inArray(youtubeCollectionWindows.status, ['failed', 'quota']),
        isDay(day) ? and(lt(youtubeCollectionWindows.startAt, dayStart(addDays(day, 1))), gt(youtubeCollectionWindows.endAt, dayStart(day))) : undefined)).returning({ id: youtubeCollectionWindows.id });
    msg = failed.length ? `${failed.length} searches will be tried again.` : 'No failed searches there.';
  } else return { ok: false, msg: 'Unknown action.' };
  await audit(editor.user.id, id, intent, msg);
  await wakeYoutube();
  return done(msg);
}

/** A person's word on where a channel is or which market a video is for. Kept through every later run, and logged with what it replaced. */
export async function correctGeography(_prev: Result, form: FormData): Promise<Result> {
  const editor = await editorOf(projectOf(form));
  if (!editor) return refused;
  const video = form.get('kind') === 'video', id = text(form, 'id', 40), given = text(form, 'country', 20).toLowerCase();
  const db = await getDb();
  // Only something found for this brand can be corrected from it.
  const [linked] = await db.select({ id: youtubeBrandVideos.videoId }).from(youtubeBrandVideos).innerJoin(youtubeVideos, eq(youtubeVideos.videoId, youtubeBrandVideos.videoId))
    .where(and(eq(youtubeBrandVideos.projectId, editor.project.id), video ? eq(youtubeVideos.videoId, id) : eq(youtubeVideos.channelId, id))).limit(1);
  if (!linked) return { ok: false, msg: 'That is no longer stored for this brand.' };
  const choice = form.get('intent') === 'clear' ? undefined : given === 'unknown' ? null : given === 'abroad' ? ABROAD : /^[a-z]{2}$/.test(given) && nameOf(given.toUpperCase()) !== given.toUpperCase() ? given.toUpperCase() : false;
  if (choice === false) return { ok: false, msg: 'Enter a two-letter country code such as IN, or “abroad” or “unknown”.' };
  const who = editor.user.name || 'a person';
  const changed = video ? await correctVideoMarket(id, choice, who) : await correctChannelCountry(id, choice, who);
  if (!changed) return { ok: false, msg: 'That is no longer stored.' };
  await audit(editor.user.id, editor.project.id, video ? 'Video market corrected' : 'Channel country corrected', correction(id, changed));
  revalidatePath('/', 'layout');
  return { ok: true, msg: choice === undefined ? 'Back to the rules.' : 'Saved. Later runs keep it.' };
}

export async function saveGeography(_prev: Result, form: FormData): Promise<Result> {
  const user = await adminUser();
  if (!user) return { ok: false, msg: 'Admins only.' };
  const before = await geoRules();
  const home = before.countries.find(({ code }) => code === HOME)!;
  const many = (name: string) => words(text(form, name, 12_000));
  const others: CountryRule[] = [];
  for (const line of text(form, 'others', 20_000).split('\n').map((row) => row.trim()).filter(Boolean)) {
    const [code, places = '', currency = '', retail = '', languages = ''] = line.split('|').map((part) => part.trim());
    if (!/^[A-Z]{2}$/.test(code) || code === HOME || !places) return { ok: false, msg: `This line needs a two-letter country and its places: ${line.slice(0, 60)}` };
    others.push({ code, places: words(places), currency: words(currency), retail: words(retail), languages: words(languages), launch: [], audience: [], contact: [] });
  }
  const next = cleanRules({ countries: [{ ...home, places: many('places'), currency: many('currency'), retail: many('retail'), launch: many('launch'), audience: many('audience'), contact: many('contact'), languages: many('languages') }, ...others],
    weights: Object.fromEntries(Object.keys(before.weights).map((key) => [key, Number(form.get(`w:${key}`))])), likely: Number(form.get('likely')), margin: Number(form.get('margin')), notPlaces: many('notPlaces'), ignoredTopics: many('ignoredTopics'), ai: form.get('ai') === 'on' });
  if (!next.countries[0].places.length) return { ok: false, msg: 'India needs at least one place name.' };
  await saveGeoRules(next);
  const changed = JSON.stringify(next) !== JSON.stringify(before);
  const redone = rulesVersion(next) !== rulesVersion(before) ? await classify(100_000) : null;
  await audit(user.id, null, 'Geography rules', changed ? `now ${rulesVersion(next)}` : 'nothing changed');
  revalidatePath('/', 'layout');
  return { ok: true, msg: redone ? `Saved. ${redone.videos} videos and ${redone.channels} channels were classified again; corrections by hand were kept.` : changed ? 'Saved.' : 'Nothing changed.' };
}

/** A person's word on a video. It is kept: later collections never change it. */
export async function reviewVideo(_prev: Result, form: FormData): Promise<Result> {
  const editor = await editorOf(projectOf(form));
  if (!editor) return refused;
  const videoId = text(form, 'videoId', 20), category = text(form, 'category', 20) as Category;
  if (!(category in CATEGORIES)) return { ok: false, msg: 'Choose what kind of video it is.' };
  const relevant = !['irrelevant', 'competitor'].includes(category);
  const changed = await (await getDb()).update(youtubeBrandVideos).set({ category, relevant, review: relevant ? 'approved' : 'rejected', reason: `Set by ${editor.user.name || 'a person'}: ${CATEGORIES[category]}.` })
    .where(and(eq(youtubeBrandVideos.projectId, editor.project.id), eq(youtubeBrandVideos.videoId, videoId))).returning({ id: youtubeBrandVideos.videoId });
  if (!changed.length) return { ok: false, msg: 'That video is no longer stored.' };
  await syncMentions(editor.project.id, [videoId], await youtubeSettings());
  await audit(editor.user.id, editor.project.id, 'Video reviewed', `${videoId}: ${category}`);
  return done(relevant ? 'Kept.' : 'Taken out.');
}
