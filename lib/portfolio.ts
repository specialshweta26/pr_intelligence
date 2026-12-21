import { and, gte, inArray, lt, eq, sql } from 'drizzle-orm';
import { brandName } from '@/lib/brand-name';
import { getCurrentUser } from '@/lib/auth';
import { getProjects } from '@/lib/data';
import { getDb, getMeta } from '@/lib/db';
import { instagramAudienceItems } from '@/lib/db/schema';
import { brandContext } from '@/lib/intelligence-context';
import { baselines, getBrandPulse, getIntelligenceEvidence, type BrandPulseRow, type IntelligenceContext } from '@/lib/intelligence-query';
import { followerHistory, periodChange } from '@/lib/metric-history';
import type { IntelligenceScope } from '@/lib/intelligence-scope';
import { socialAccountDashboard } from '@/lib/social-accounts';

export const portfolioHiddenKey = 'portfolio:hidden-projects';
/** The example project created on first run. It is not a brand, so it starts outside the portfolio. */
const exampleProject = 'Artificial Intelligence';

type Project = Awaited<ReturnType<typeof getProjects>>[number];
export type Side = BrandPulseRow['kind'];
export type Tally = Pick<BrandPulseRow, 'items' | 'previous' | 'positive' | 'neutral' | 'mixed' | 'negative' | 'unclassified'> & { interactions: number | null };

export function tally(rows: BrandPulseRow[]): Tally {
  const sum = (key: 'items' | 'previous' | 'positive' | 'neutral' | 'mixed' | 'negative' | 'unclassified') =>
    rows.reduce((total, row) => total + Number(row[key]), 0);
  const measured = rows.filter(({ interactions }) => interactions != null);
  return {
    items: sum('items'), previous: sum('previous'), positive: sum('positive'), neutral: sum('neutral'), mixed: sum('mixed'),
    negative: sum('negative'), unclassified: sum('unclassified'),
    interactions: measured.length ? measured.reduce((total, row) => total + Number(row.interactions), 0) : null,
  };
}

/** Net sentiment from -100 to +100 over classified items, or null when nothing is classified. */
export function netSentiment({ positive, neutral, mixed, negative }: Pick<Tally, 'positive' | 'neutral' | 'mixed' | 'negative'>) {
  const classified = positive + neutral + mixed + negative;
  return classified ? 100 * (positive - negative) / classified : null;
}

/** Items that can have a sentiment. YouTube videos have none until YouTube approves it. */
export const rateable = ({ positive, neutral, mixed, negative, unclassified }: Pick<Tally, 'positive' | 'neutral' | 'mixed' | 'negative' | 'unclassified'>) =>
  positive + neutral + mixed + negative + unclassified;

/** Sum the rows that share a label, largest first. Labels with no items in the period are dropped. */
export function rank(rows: BrandPulseRow[]) {
  const groups = new Map<string, BrandPulseRow[]>();
  for (const row of rows) groups.set(row.label, [...groups.get(row.label) ?? [], row]);
  return [...groups].map(([label, entries]) => ({
    label, detail: entries[0].detail, ...tally(entries),
    article: tally(entries.filter(({ kind }) => kind === 'article')),
    post: tally(entries.filter(({ kind }) => kind === 'post')),
    video: tally(entries.filter(({ kind }) => kind === 'video')),
    audience: tally(entries.filter(({ kind }) => kind === 'audience')),
  })).filter(({ items }) => items > 0).sort((a, b) => b.items - a.items || a.label.localeCompare(b.label));
}

async function audienceTone(projectId: number, accounts: string[], scope: IntelligenceScope) {
  const result = new Map<string, Tally>();
  if (!accounts.length) return result;
  const db = await getDb();
  const rows = await db.select({
    accountId: instagramAudienceItems.accountId, sentiment: instagramAudienceItems.sentiment, n: sql<number>`count(*)::int`,
  }).from(instagramAudienceItems).where(and(
    eq(instagramAudienceItems.projectId, projectId), inArray(instagramAudienceItems.accountId, accounts),
    gte(instagramAudienceItems.publishedAt, new Date(scope.from)), lt(instagramAudienceItems.publishedAt, new Date(scope.to)),
  )).groupBy(instagramAudienceItems.accountId, instagramAudienceItems.sentiment);
  for (const { accountId, sentiment, n } of rows) {
    const entry = result.get(accountId) ?? { items: 0, previous: 0, positive: 0, neutral: 0, mixed: 0, negative: 0, unclassified: 0, interactions: null };
    const tone = sentiment === 'positive' || sentiment === 'negative' || sentiment === 'neutral' || sentiment === 'mixed' ? sentiment : 'unclassified';
    entry[tone] += n;
    entry.items += n;
    result.set(accountId, entry);
  }
  return result;
}

const profileUrls: Record<string, (id: string) => string> = {
  instagram: (id) => `https://www.instagram.com/${id}/`, x: (id) => `https://x.com/${id}`,
  facebook: (id) => `https://www.facebook.com/${id}`, linkedin: (id) => `https://www.linkedin.com/company/${id}`,
};

export async function brandSnapshot(project: Project, scope: IntelligenceScope, latest = 4) {
  const user = await getCurrentUser();
  if (!user) return null;
  const context = await brandContext(project, scope, user);
  return snapshotOf(context, scope, latest);
}

/** The same figures for a scope that is already resolved. */
export async function snapshotOf(context: Awaited<ReturnType<typeof brandContext>> & IntelligenceContext, scope: IntelligenceScope, latest = 4) {
  const { project } = context;
  const newest = (kind: 'article' | 'post' | 'video') => scope.kind && scope.kind !== kind ? { rows: [], total: 0 }
    : getIntelligenceEvidence({ ...context, scope: { ...context.scope, kind } }, { page: 1 }, latest);
  const [pulse, compared, social, tones, articles, posts, videos] = await Promise.all([
    getBrandPulse(context), baselines(context), socialAccountDashboard(project, scope),
    audienceTone(project.id, context.instagramAccounts, scope), newest('article'), newest('post'), newest('video'),
  ]);
  const followers = await followerHistory(project.id, social.accounts.map(({ key }) => key), scope.end);
  const section = (name: BrandPulseRow['section']) => pulse.filter((row) => row.section === name);
  const side = (kind: Side) => tally(section('side').filter((row) => row.kind === kind));
  const video = side('video');
  const all = tally(section('side'));
  // A total is compared without YouTube while YouTube's earlier days are missing.
  const steady = compared.video || !(video.items + video.previous);
  return {
    project, name: brandName(project.name), scope: context.scope, baseline: compared.base, videoBaseline: compared.video,
    all, video, compared: steady ? all : tally(section('side').filter(({ kind }) => kind !== 'video')), comparedWithoutVideo: !steady,
    /** YouTube videos are counted here, but have no sentiment, themes or interactions until YouTube approves it. */
    videoWithheld: rateable(video) < video.items, article: side('article'), post: side('post'), audience: side('audience'),
    themes: rank(section('theme')), topics: rank(section('topic')), sources: rank(section('source')),
    publications: rank(section('publication')), slots: section('slot'), themeSources: section('themeSource'),
    articles: articles.rows, posts: posts.rows, videos: videos.rows,
    handles: social.accounts.map(({ key, platform, identifier, label, followers: current, totals, issue, refreshedAt, credentialSet }) => ({
      key, platform, identifier, label, followers: current, totals, issue, refreshedAt, credentialSet,
      growth: periodChange(followers.get(key) ?? [], scope.start, scope.end),
      // Instagram profile links need the username. An account ID alone does not resolve.
      url: platform === 'instagram' ? (label.startsWith('@') ? profileUrls.instagram(label.slice(1)) : undefined) : profileUrls[platform]?.(identifier),
      tone: platform === 'instagram' ? tones.get(identifier) ?? null : null,
    })),
  };
}
export type BrandSnapshot = NonNullable<Awaited<ReturnType<typeof brandSnapshot>>>;

/** Brands left out of All brands. Until someone chooses, only Agilitas Brand Intelligence's example project is hidden. */
export const isHiddenBrand = (project: { id: number; name: string }, hidden: number[] | null) =>
  hidden ? hidden.includes(project.id) : project.name === exampleProject;

export async function portfolioProjects() {
  const [available, hidden] = await Promise.all([getProjects(), getMeta<number[]>(portfolioHiddenKey)]);
  const isHidden = (project: Project) => isHiddenBrand(project, hidden);
  return { shown: available.filter((project) => !isHidden(project)), hidden: available.filter(isHidden) };
}

export type Highlight = { tone: 'good' | 'bad' | 'info' | 'setup'; text: string; href: string; action: string };

/** Plain statements computed from the same counts, each with the link that proves or fixes it. */
export function highlights(brand: BrandSnapshot, links: {
  evidence: (filters: Record<string, string | undefined>) => string; accounts: string;
}, themeName: (id: string) => string): Highlight[] {
  const found: Highlight[] = [];
  const { name, all, article, post, video } = brand;
  const rated = rateable(all);
  if (!all.items) return [{ tone: 'setup', text: `${name} has no matching coverage in this period.`, href: links.evidence({}), action: 'Check filters' }];
  const worst = brand.themes.filter(({ label, negative }) => label !== 'other' && negative >= 2)
    .sort((a, b) => b.negative / b.items - a.negative / a.items)[0];
  if (worst) found.push({ tone: 'bad', text: `${name}: ${themeName(worst.label)} draws the most criticism, with ${worst.negative} negative of ${worst.items} items.`,
    href: links.evidence({ theme: worst.label, sentiment: 'negative' }), action: 'Read them' });
  for (const [kind, label, side, compared] of [['article', 'news articles', article, brand.baseline], ['post', 'social posts', post, brand.baseline], ['video', 'YouTube videos', video, brand.videoBaseline]] as const) {
    if (!compared || side.previous < 5) continue;
    const change = Math.round((side.items / side.previous - 1) * 100);
    if (Math.abs(change) >= 25) found.push({ tone: change > 0 ? 'good' : 'bad', text: `${name}: ${label} ${change > 0 ? 'up' : 'down'} ${Math.abs(change)}% on the previous period.`,
      href: links.evidence({ kind }), action: 'See items' });
  }
  const lead = brand.themes.find(({ label }) => label !== 'other' && label !== 'market');
  if (lead) found.push({ tone: 'info', text: `${name} is mostly discussed for ${themeName(lead.label)}, in ${lead.items} of ${rated} items.`,
    href: links.evidence({ theme: lead.label }), action: 'See items' });
  if (all.unclassified >= 10 && all.unclassified / rated >= 0.3) found.push({ tone: 'setup',
    text: `${name}: ${all.unclassified} of ${rated} items have no sentiment yet, so its tone and themes are incomplete.`,
    href: links.evidence({ sentiment: 'unclassified' }), action: 'See items' });
  if (!brand.handles.length) found.push({ tone: 'setup', text: `${name} has no connected social handle.`, href: links.accounts, action: 'Connect one' });
  return found;
}
