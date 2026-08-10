import { z } from 'zod';
import {
  IsoDateTimeStringSchema,
  NonEmptyStringSchema,
} from './common.js';
import {
  JiraIssueIdentitySchema,
  JiraIssueLocatorSchema,
  JiraIssuePatchSchema,
  JiraIssueRevisionSchema,
  JiraIssueSnapshotSchema,
} from './jira.js';
import {
  ConversationTurnSchema,
} from './conversation.js';
import { EvidenceReferenceSchema } from './repositories.js';

export const CollaborativeEditStageKindSchema = z.enum([
  'business_refinement',
  'technical_resolution',
]);

export const CollaborativeEditSessionStatusSchema = z.enum([
  'queued',
  'agent_working',
  'needs_human',
  'draft_ready',
  'publishing',
  'completed',
  'failed',
]);

export const CollaborativeEditSessionPublicSchema = z.object({
  id: NonEmptyStringSchema,
  projectId: NonEmptyStringSchema,
  stage: CollaborativeEditStageKindSchema,
  status: CollaborativeEditSessionStatusSchema,
  jiraIssue: JiraIssueIdentitySchema,
  jiraRevision: JiraIssueRevisionSchema,
  workspaceUrl: z.string().url(),
  activeJobId: NonEmptyStringSchema.nullable(),
  openQuestionId: NonEmptyStringSchema.nullable(),
  createdAt: IsoDateTimeStringSchema,
  updatedAt: IsoDateTimeStringSchema,
}).strict();

/**
 * A proposal is a temporary Jira patch. It becomes a first-class object only
 * while it is waiting for approval; Jira remains the approved artifact.
 */
export const CollaborativeEditProposalSchema = z.object({
  proposalId: NonEmptyStringSchema,
  baseRevision: JiraIssueRevisionSchema,
  patch: JiraIssuePatchSchema,
  rationale: NonEmptyStringSchema.max(20_000).optional(),
  evidence: z.array(EvidenceReferenceSchema).max(250),
  createdAt: IsoDateTimeStringSchema,
}).strict();

export const CollaborativeEditSessionDetailSchema =
  CollaborativeEditSessionPublicSchema.extend({
    /** A read-through view for rendering the pending Jira diff. */
    currentIssue: JiraIssueSnapshotSchema.optional(),
    conversation: z.array(ConversationTurnSchema).max(500),
    evidence: z.array(EvidenceReferenceSchema).max(500),
    proposal: CollaborativeEditProposalSchema.nullable(),
    failure: NonEmptyStringSchema.nullable(),
  }).strict();

/**
 * Project-scoped routes carry the project in the URL.  Creation is atomic: the
 * server reads Jira, creates the session and schedules its first job in one
 * application operation.  Clients never provide a Jira revision here.
 */
export const CreateCollaborativeEditSessionInputSchema = z.object({
  stage: CollaborativeEditStageKindSchema,
  jiraIssue: JiraIssueLocatorSchema,
  idempotencyKey: NonEmptyStringSchema.max(255),
}).strict();

export const AnswerCollaborativeEditInputSchema = z.object({
  questionId: NonEmptyStringSchema,
  answer: NonEmptyStringSchema.max(20_000),
  idempotencyKey: NonEmptyStringSchema.max(255),
}).strict();

/** A proposal submitted by a paired customer runner. */
export const ProposeCollaborativeEditInputSchema = z.object({
  baseRevision: JiraIssueRevisionSchema,
  patch: JiraIssuePatchSchema,
  rationale: NonEmptyStringSchema.max(20_000).optional(),
  evidence: z.array(EvidenceReferenceSchema).max(250),
}).strict();

export const ApproveCollaborativeEditInputSchema = z.object({
  proposalId: NonEmptyStringSchema,
  expectedRevision: JiraIssueRevisionSchema,
  idempotencyKey: NonEmptyStringSchema.max(255),
}).strict();

export const CollaborativeEditApprovalAcceptedSchema = z.object({
  outcome: z.literal('accepted'),
  sessionId: NonEmptyStringSchema,
  status: z.literal('publishing'),
  outboxJobId: NonEmptyStringSchema,
  publishedAgainst: JiraIssueRevisionSchema,
}).strict();

export const CollaborativeEditApprovalConflictSchema = z.object({
  outcome: z.literal('conflict'),
  sessionId: NonEmptyStringSchema,
  status: z.literal('draft_ready'),
  expectedRevision: JiraIssueRevisionSchema,
  actualRevision: JiraIssueRevisionSchema,
}).strict();

export const CollaborativeEditApprovalResultSchema = z.discriminatedUnion('outcome', [
  CollaborativeEditApprovalAcceptedSchema,
  CollaborativeEditApprovalConflictSchema,
]);

export type CollaborativeEditStageKind = z.infer<typeof CollaborativeEditStageKindSchema>;
export type CollaborativeEditSessionStatus = z.infer<typeof CollaborativeEditSessionStatusSchema>;
export type CollaborativeEditSessionPublic = z.infer<typeof CollaborativeEditSessionPublicSchema>;
export type CollaborativeEditSessionDetail = z.infer<typeof CollaborativeEditSessionDetailSchema>;
export type CollaborativeEditProposal = z.infer<typeof CollaborativeEditProposalSchema>;
export type CreateCollaborativeEditSessionInput = z.infer<typeof CreateCollaborativeEditSessionInputSchema>;
export type AnswerCollaborativeEditInput = z.infer<typeof AnswerCollaborativeEditInputSchema>;
export type ProposeCollaborativeEditInput = z.infer<typeof ProposeCollaborativeEditInputSchema>;
export type ApproveCollaborativeEditInput = z.infer<typeof ApproveCollaborativeEditInputSchema>;
export type CollaborativeEditApprovalAccepted = z.infer<typeof CollaborativeEditApprovalAcceptedSchema>;
export type CollaborativeEditApprovalConflict = z.infer<typeof CollaborativeEditApprovalConflictSchema>;
export type CollaborativeEditApprovalResult = z.infer<typeof CollaborativeEditApprovalResultSchema>;
