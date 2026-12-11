import { z } from 'zod';

/** Stage 3 internal review (B-15, C-06): what one reviewer answers. */
export const REVIEW_RESPONSES = ['APPROVED', 'APPROVED_WITH_CHANGES', 'REJECTED'] as const;
export type ReviewResponse = (typeof REVIEW_RESPONSES)[number];

export const REVIEW_RESPONSE_LABELS: Record<ReviewResponse, string> = {
  APPROVED: 'Approved',
  APPROVED_WITH_CHANGES: 'Approved with changes',
  REJECTED: 'Rejected',
};

/** More reviewers than this on one draft is a sign of a wrong selection. */
export const MAX_REVIEWERS = 10;

const rowVersion = z.number().int().min(0);

export const nominateReviewersRequestSchema = z.strictObject({
  rowVersion,
  userIds: z.array(z.number().int().positive()).min(1).max(MAX_REVIEWERS),
});
export type NominateReviewersRequest = z.infer<typeof nominateReviewersRequestSchema>;

/** Removing a reviewer who has not answered, for example someone on leave, needs a reason (B-25). */
export const removeReviewerRequestSchema = z.strictObject({
  rowVersion,
  reason: z.string().trim().min(3, 'Give the reason for removing the reviewer').max(500),
});
export type RemoveReviewerRequest = z.infer<typeof removeReviewerRequestSchema>;

export const reviewResponseRequestSchema = z
  .strictObject({
    rowVersion,
    response: z.enum(REVIEW_RESPONSES),
    comment: z.string().trim().max(2000).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.response !== 'APPROVED' && !value.comment) {
      ctx.addIssue({
        code: 'custom',
        path: ['comment'],
        message: `"${REVIEW_RESPONSE_LABELS[value.response]}" needs a comment`,
      });
    }
  });
export type ReviewResponseRequest = z.infer<typeof reviewResponseRequestSchema>;

/**
 * The SOP owner or DSS Manager records the answer a reviewer gave outside the system,
 * for example by e-mail or in a meeting, with a note of where it came from (B-25).
 */
export const outsideReviewRequestSchema = z.strictObject({
  rowVersion,
  response: z.enum(REVIEW_RESPONSES),
  note: z.string().trim().min(3, 'Say how and when the reviewer answered').max(2000),
});
export type OutsideReviewRequest = z.infer<typeof outsideReviewRequestSchema>;

export interface ReviewView {
  id: number;
  draftNo: number;
  reviewer: { id: number; fullName: string; team: string };
  nominatedBy: string;
  nominatedAt: string;
  response: ReviewResponse | null;
  responseLabel: string | null;
  comment: string | null;
  respondedAt: string | null;
  /** Who recorded an answer given outside the system; null when the reviewer answered here. */
  recordedBy: string | null;
}

/** Someone who can be nominated: any active user except the SOP owner (B-15). */
export interface ReviewerCandidate {
  id: number;
  fullName: string;
  email: string;
  team: string;
}

/** Audit actions of the review, also shown in the workflow history. */
export const REVIEW_AUDIT_ACTIONS = {
  NOMINATED: 'REVIEWER_NOMINATED',
  REMOVED: 'REVIEWER_REMOVED',
  RESPONDED: 'REVIEW_SUBMITTED',
  RECORDED_OUTSIDE: 'REVIEW_RECORDED_OUTSIDE',
} as const;
