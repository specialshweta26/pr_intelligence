import type { coverageReviews } from '@/lib/db/schema';

export type CoverageReview = typeof coverageReviews.$inferSelect;

export const coverageDecisions = { pending: 'Needs review', included: 'Keep', excluded: 'Dismiss' } as const;
export const coverageProminence = { headline: 'Headline mention', substantial: 'Substantial mention', passing: 'Passing mention' } as const;
export const coverageClassification = { editorial: 'Editorial coverage', release: 'Press release or wire pickup' } as const;

export function latestCoverageReview(copies: readonly { review?: CoverageReview | null }[]) {
  let latest: CoverageReview | null = null;
  for (const { review } of copies) {
    if (review && (!latest || review.reviewedAt > latest.reviewedAt
      || (review.reviewedAt.getTime() === latest.reviewedAt.getTime() && review.mentionId > latest.mentionId))) latest = review;
  }
  return latest;
}
