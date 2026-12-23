'use server';

import { and, eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth';
import { hydrateConnectorCredentials } from '@/lib/connector-credentials';
import { newscatcher } from '@/lib/connectors/newscatcher';
import { isGoal } from '@/lib/campaign-planner';
import { getCurrentProject, getProjects } from '@/lib/data';
import { getDb } from '@/lib/db';
import { mediaListContacts, mediaLists, prCampaigns, prPitches, prPlacements } from '@/lib/db/schema';
import {
  adoptCampaign, approvedPitch, confirmCampaignPlacement, contactIdentity, insertCampaign, journalistEvidence, positiveId,
  readEventFilters, searchJournalists, uniqueJournalists, webUrl, type JournalistEvidence,
} from '@/lib/media-relations';
import { isDemoMode } from '@/lib/session';
import { editorOf } from '@/lib/youtube/access';

type Result = { ok: boolean; msg: string };
type SearchResult = Result & { results?: JournalistEvidence[]; beat?: string };

const value = (form: FormData, name: string, limit: number) => {
  const field = form.get(name);
  return typeof field === 'string' ? field.trim().slice(0, limit) : '';
};
const id = (form: FormData, name: string) => positiveId(form.get(name));
const failure = (msg: string): Result => ({ ok: false, msg });

/** Pitches and placements are shown here and on the campaign in the planner. */
function refresh() {
  revalidatePath('/media/campaigns');
  revalidatePath('/planner', 'layout');
}

async function context(form: FormData) {
  if (isDemoMode()) return null;
  const [project, user] = await Promise.all([getCurrentProject(), getCurrentUser()]);
  // Bind every submission to the project used to render its form, including after a project switch.
  return project && user && project.id === id(form, 'projectId') ? { project, user } : null;
}

export async function findJournalists(_previous: SearchResult | null, form: FormData): Promise<SearchResult> {
  const ctx = await context(form);
  if (!ctx) return failure('Open the active project and try again.');
  const beat = value(form, 'beat', 100);
  if (beat.length < 2) return failure('Enter a beat such as footwear or retail.');
  const market = value(form, 'country', 2).toLowerCase();
  const country = /^[a-z]{2}$/.test(market) ? market : undefined;
  const local = await searchJournalists(ctx.project.id, beat, country);
  let external: JournalistEvidence[] = [];
  let msg = '';
  if (form.get('live') === 'on') {
    await hydrateConnectorCredentials();
    if (!newscatcher.enabled()) {
      msg = 'Connect NewsCatcher under Sources to search outside the archive.';
    } else {
      try {
        const articles = await newscatcher.fetchMentions({
          anyTerms: [beat], allTerms: [], excludeTerms: [], languages: ctx.project.languages.length ? ctx.project.languages : ['en'],
          countries: country ? [country] : [],
        });
        external = articles.map(journalistEvidence).filter((item) => item !== null)
          .filter((item) => !country || item.country?.toLowerCase() === country);
        if (country && !external.length) msg = 'No NewsCatcher bylines included the requested country. Try all source countries.';
      } catch {
        msg = 'NewsCatcher search failed. Showing the results already collected.';
      }
    }
  }
  return { ok: true, msg, results: uniqueJournalists([...local, ...external]), beat };
}

export async function createMediaList(_previous: Result | null, form: FormData): Promise<Result> {
  const ctx = await context(form);
  if (!ctx) return failure('Open the active project and try again.');
  const name = value(form, 'name', 100);
  if (!name) return failure('Enter a list name.');
  const db = await getDb();
  const [list] = await db.insert(mediaLists).values({ projectId: ctx.project.id, name })
    .onConflictDoNothing().returning({ id: mediaLists.id });
  if (!list) return failure('A list with this name already exists.');
  revalidatePath('/media/lists');
  redirect(`/media/lists?list=${list.id}`);
}

export async function saveMediaContact(_previous: Result | null, form: FormData): Promise<Result> {
  const ctx = await context(form);
  if (!ctx) return failure('Open the active project and try again.');
  const listId = id(form, 'listId');
  const name = value(form, 'name', 150);
  const outlet = value(form, 'outlet', 150);
  const beat = value(form, 'beat', 100);
  const email = value(form, 'email', 254);
  const evidence = value(form, 'evidence', 2048);
  const evidenceUrl = webUrl(evidence);
  if (!listId || !name || !outlet || !beat) return failure('Choose a list and enter a name, outlet, and beat.');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return failure('Enter a valid email.');
  if (evidence && !evidenceUrl) return failure('Enter an HTTP or HTTPS article link.');
  const db = await getDb();
  const [list] = await db.select({ id: mediaLists.id }).from(mediaLists)
    .where(and(eq(mediaLists.id, listId), eq(mediaLists.projectId, ctx.project.id)));
  if (!list) return failure('The list is unavailable in this project.');
  const [contact] = await db.insert(mediaListContacts).values({
    listId, identity: contactIdentity(name, outlet), name, outlet, beat,
    email: email || null, evidenceUrl, notes: value(form, 'notes', 600) || null,
  }).onConflictDoNothing().returning({ id: mediaListContacts.id });
  revalidatePath('/media/lists');
  revalidatePath('/media/campaigns');
  return { ok: true, msg: contact ? 'Added to the media list.' : 'This journalist is already on the list.' };
}

export async function removeMediaContact(_previous: Result | null, form: FormData): Promise<Result> {
  const ctx = await context(form);
  const contactId = id(form, 'contactId');
  if (!ctx || !contactId) return failure('The contact is unavailable.');
  const db = await getDb();
  const [contact] = await db.select({ id: mediaListContacts.id }).from(mediaListContacts)
    .innerJoin(mediaLists, eq(mediaListContacts.listId, mediaLists.id))
    .where(and(eq(mediaListContacts.id, contactId), eq(mediaLists.projectId, ctx.project.id)));
  if (!contact) return failure('The contact is unavailable.');
  await db.delete(mediaListContacts).where(eq(mediaListContacts.id, contact.id));
  revalidatePath('/media/lists');
  revalidatePath('/media/campaigns');
  return { ok: true, msg: 'Removed from the list.' };
}

export async function createCampaign(_previous: Result | null, form: FormData): Promise<Result> {
  const ctx = await context(form);
  if (!ctx) return failure('Open the active project and try again.');
  const name = value(form, 'name', 100);
  if (!name) return failure('Enter a campaign name.');
  const db = await getDb();
  const objective = value(form, 'objective', 600);
  let campaignId: number;
  // The planner's campaigns belong to its owner and admins. Anyone else can still keep a log of their outreach.
  if (await editorOf(ctx.project.id)) {
    const goal = value(form, 'goal', 20);
    if (!isGoal(goal)) return failure('Choose a goal.');
    campaignId = (await db.transaction((tx) => insertCampaign(tx, { projectId: ctx.project.id, name, goal, reason: objective, createdBy: ctx.user.id }))).prId;
  } else {
    const [campaign] = await db.insert(prCampaigns).values({ projectId: ctx.project.id, name, objective: objective || null }).onConflictDoNothing().returning({ id: prCampaigns.id });
    if (!campaign) return failure('A campaign with this name already exists.');
    campaignId = campaign.id;
  }
  const params = new URLSearchParams({ campaign: String(campaignId) });
  for (const key of ['event', 'days', 'country', 'query']) {
    const item = value(form, key, 160);
    if (item) params.set(key, item);
  }
  refresh();
  redirect(`/media/campaigns?${params}`);
}

export async function addToPlanner(_previous: Result | null, form: FormData): Promise<Result> {
  const access = await editorOf(id(form, 'projectId') ?? 0);
  const campaignId = id(form, 'campaignId');
  const goal = value(form, 'goal', 20);
  if (!access || !campaignId) return failure('Only an admin or the brand’s owner can add a campaign to the planner.');
  if (!isGoal(goal)) return failure('Choose a goal.');
  const planId = await adoptCampaign(access.project.id, campaignId, goal, access.user.id);
  if (!planId) return failure('This campaign is already in the planner.');
  refresh();
  redirect(`/planner/${planId}?rs=1&brand=${access.project.id}`);
}

/** The campaign of a form sent from here or from the planner, for someone who may open its brand. */
async function campaignContext(form: FormData) {
  if (isDemoMode()) return null;
  const [projects, user] = await Promise.all([getProjects(), getCurrentUser()]);
  const project = projects.find((entry) => entry.id === id(form, 'projectId'));
  const ctx = project && user ? { project, user } : null;
  const campaignId = id(form, 'campaignId');
  if (!ctx || !campaignId) return null;
  const db = await getDb();
  const [campaign] = await db.select({ id: prCampaigns.id }).from(prCampaigns)
    .where(and(eq(prCampaigns.id, campaignId), eq(prCampaigns.projectId, ctx.project.id)));
  return campaign ? { ...ctx, db, campaignId } : null;
}

const statuses = ['planned', 'sent', 'replied', 'declined'] as const;
function pitchStatus(form: FormData) {
  return statuses.find((status) => status === form.get('status'));
}

export async function logPitch(_previous: Result | null, form: FormData): Promise<Result> {
  const ctx = await campaignContext(form);
  if (!ctx) return failure('The campaign is unavailable.');
  const contentId = id(form, 'contentId');
  const written = contentId ? await approvedPitch(ctx.campaignId, contentId) : null;
  if (contentId && !written) return failure('Approve this pitch before you log it as sent.');
  const subject = written ?? value(form, 'subject', 200);
  const activityDate = value(form, 'date', 10);
  const date = new Date(activityDate);
  const status = pitchStatus(form);
  if (!status || !subject || !/^\d{4}-\d\d-\d\d$/.test(activityDate) || Number.isNaN(date.getTime())
    || date.toISOString().slice(0, 10) !== activityDate || activityDate.startsWith('0000')) return failure('Enter a subject, date, and status.');
  const contactId = id(form, 'contactId');
  let recipient = value(form, 'recipient', 250);
  if (contactId) {
    const [contact] = await ctx.db.select({ name: mediaListContacts.name, outlet: mediaListContacts.outlet })
      .from(mediaListContacts).innerJoin(mediaLists, eq(mediaListContacts.listId, mediaLists.id))
      .where(and(eq(mediaListContacts.id, contactId), eq(mediaLists.projectId, ctx.project.id)));
    if (!contact) return failure('This contact is unavailable in the active project.');
    recipient = `${contact.name} · ${contact.outlet}`;
  }
  if (!recipient) return failure('Choose a contact from a media list or enter a recipient.');
  await ctx.db.insert(prPitches).values({
    campaignId: ctx.campaignId, contentId, recipient, subject, activityDate, status,
    notes: value(form, 'notes', 1000) || null, loggedBy: ctx.user.id,
  });
  refresh();
  return { ok: true, msg: 'Pitch logged.' };
}

export async function updatePitch(_previous: Result | null, form: FormData): Promise<Result> {
  const ctx = await campaignContext(form);
  const pitchId = id(form, 'pitchId');
  const status = pitchStatus(form);
  if (!ctx || !pitchId || !status) return failure('The pitch is unavailable.');
  const [pitch] = await ctx.db.update(prPitches).set({ status })
    .where(and(eq(prPitches.id, pitchId), eq(prPitches.campaignId, ctx.campaignId))).returning({ id: prPitches.id });
  refresh();
  return pitch ? { ok: true, msg: 'Pitch status updated.' } : failure('The pitch is unavailable.');
}

export async function confirmPlacement(_previous: Result | null, form: FormData): Promise<Result> {
  const ctx = await context(form);
  const campaignId = id(form, 'campaignId');
  const eventId = id(form, 'event');
  const articleId = id(form, 'articleId');
  if (!ctx || !campaignId || !eventId || !articleId) return failure('Choose a campaign and an event article.');
  const result = await confirmCampaignPlacement({
    projectId: ctx.project.id, campaignId, eventId, articleId, pitchId: id(form, 'pitchId'),
    userId: ctx.user.id, filters: readEventFilters(form.get('days'), form.get('country'), form.get('query')),
  });
  refresh();
  return result;
}

export async function removePlacement(_previous: Result | null, form: FormData): Promise<Result> {
  const ctx = await campaignContext(form);
  const placementId = id(form, 'placementId');
  if (!ctx || !placementId) return failure('The placement is unavailable.');
  const [placement] = await ctx.db.delete(prPlacements)
    .where(and(eq(prPlacements.id, placementId), eq(prPlacements.campaignId, ctx.campaignId))).returning({ id: prPlacements.id });
  refresh();
  return placement ? { ok: true, msg: 'Confirmation removed.' } : failure('The placement is unavailable.');
}
