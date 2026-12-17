import { getAgilitasScope, agilitasMentionWhere } from '@/lib/agilitas-scope-server';
import { and, eq, gte, notInArray } from 'drizzle-orm';
import { coverageDuplicates, isNewsWrapper } from '@/lib/brand-events';
import { type CoverageReview, latestCoverageReview } from '@/lib/coverage-decision';
import { getDb } from '@/lib/db';
import { coverageReviews, mentions, type projects } from '@/lib/db/schema';
import { projectCoverage } from '@/lib/one8-coverage';
import { isPressRelease, nonEditorialSources } from '@/lib/pr-intelligence';

export async function coverageReviewQueue(project: typeof projects.$inferSelect, options: { days: number; article?: number }) {
  const db = await getDb();
  const filters = await getAgilitasScope();
  const scope = options.article ? eq(mentions.projectId, project.id) : projectCoverage(project, filters?.market).where;
  const rows = await db.select({
    mention: {
      id: mentions.id, title: mentions.title, content: mentions.content, kind: mentions.kind, url: mentions.url,
      publishedAt: mentions.publishedAt, source: mentions.source, externalId: mentions.externalId,
      community: mentions.community, author: mentions.author, sentiment: mentions.sentiment,
    },
    review: coverageReviews,
  }).from(mentions).leftJoin(coverageReviews, eq(coverageReviews.mentionId, mentions.id))
    .where(and(scope, eq(mentions.kind, 'article'), notInArray(mentions.source, nonEditorialSources),
      filters ? agilitasMentionWhere(filters) : gte(mentions.publishedAt, new Date(Date.now() - options.days * 86400_000))));
  return coverageDuplicates(rows)
    .filter((copies) => !options.article || copies.some(({ mention }) => mention.id === options.article))
    .map((copies) => {
      const review = latestCoverageReview(copies);
      const { mention } = copies.find(({ mention }) => mention.url && !isNewsWrapper(mention.url)) ?? copies[0];
      return { mention, review, copies: copies.length, release: copies.some(({ mention: copy }) => isPressRelease(copy, review)) };
    });
}

export async function saveArticleReview(projectId: number, draft: Omit<CoverageReview, 'reviewedAt'>) {
  const db = await getDb();
  const [article] = await db.select({ id: mentions.id }).from(mentions)
    .where(and(eq(mentions.projectId, projectId), eq(mentions.id, draft.mentionId), eq(mentions.kind, 'article'),
      notInArray(mentions.source, nonEditorialSources)));
  if (!article) return false;
  const review = { ...draft, reviewedAt: new Date() };
  await db.insert(coverageReviews).values(review).onConflictDoUpdate({
    target: coverageReviews.mentionId,
    set: review,
  });
  return true;
}
