import { and, desc, eq, isNotNull, ne } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { brandGuides, campaignContent, campaignPlans } from '@/lib/db/schema';

export const GUIDE = {
  about: ['What the brand is', 'What it sells, for whom, and what makes it different.', 1500], audiences: ['Who it speaks to', 'One group per line, with what matters to them.', 1500],
  products: ['Products and facts', 'Names, features and facts that copy may use. One per line.', 3000], messages: ['Main messages', 'What people should remember. One per line.', 1500],
  voice: ['Tone of voice', 'How it sounds. Content Studio and other pages use this too.', 500], visual: ['Look', 'Colours, photo style, logo rules.', 1500],
  avoid: ['Never say', 'Words and claims to avoid, one per line. Copy that uses one cannot be approved.', 1500],
} as const satisfies Record<string, readonly [string, string, number]>;
export type GuideField = keyof typeof GUIDE;
export type Guide = Record<GuideField, string>;
export const guideFields = Object.keys(GUIDE) as GuideField[];

export async function guideOf(project: { id: number; brandVoice: string | null }): Promise<Guide> {
  const [row] = await (await getDb()).select().from(brandGuides).where(eq(brandGuides.projectId, project.id));
  return { ...Object.fromEntries(guideFields.map((field) => [field, field === 'voice' ? '' : row?.[field] ?? ''])) as Guide, voice: project.brandVoice ?? '' };
}

export async function saveGuide(projectId: number, userId: number, guide: Guide) {
  const { about, audiences, products, messages, visual, avoid } = guide;
  const set = { about, audiences, products, messages, visual, avoid, updatedBy: userId, updatedAt: new Date() };
  await (await getDb()).insert(brandGuides).values({ projectId, ...set }).onConflictDoUpdate({ target: brandGuides.projectId, set });
}

/** What earlier campaigns of the brand leave for the next one: their lessons, and approved copy for the same channel. */
export async function pastWork(projectId: number, planId: number, channel?: string) {
  const db = await getDb();
  const [lessons, approved] = await Promise.all([
    db.select({ campaign: campaignPlans.name, learned: campaignPlans.learned }).from(campaignPlans).where(and(eq(campaignPlans.projectId, projectId), ne(campaignPlans.id, planId), ne(campaignPlans.learned, ''))).orderBy(desc(campaignPlans.updatedAt)).limit(3),
    channel ? db.select({ parts: campaignContent.parts }).from(campaignContent).innerJoin(campaignPlans, eq(campaignPlans.id, campaignContent.planId))
      .where(and(eq(campaignPlans.projectId, projectId), eq(campaignContent.channel, channel), isNotNull(campaignContent.approvedAt))).orderBy(desc(campaignContent.approvedAt)).limit(2) : [],
  ]);
  return { lessons, approved: approved.map(({ parts }) => parts) };
}
