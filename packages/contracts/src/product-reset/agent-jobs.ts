import { z } from 'zod';
import {
  IsoDateTimeStringSchema,
  NonEmptyStringSchema,
} from './common.js';
import {
  CollaborativeEditStageKindSchema,
} from './collaborative-edit.js';
import {
  ConversationQuestionSchema,
  ConversationTurnSchema,
} from './conversation.js';
import {
  JiraIssueSnapshotSchema,
  JiraIssuePatchSchema,
  JiraIssueRevisionSchema,
} from './jira.js';
import {
  ConfluenceEvidenceReferenceSchema,
  EvidenceReferenceSchema,
  RepositoryMappingIdentitySchema,
} from './repositories.js';
import {
  ExecutionJobPayloadSchema,
  ExecutionCompletedResultSchema,
  ExecutionFailedResultSchema,
} from './execution.js';

/** A lease is only returned after a successful claim and must fence writes. */
export const AgentJobLeaseSchema = z.object({
  ownerId: NonEmptyStringSchema.max(255),
  fencingToken: NonEmptyStringSchema.max(255),
  expiresAt: IsoDateTimeStringSchema,
}).strict();

/** This vocabulary intentionally mirrors the product-reset agent_jobs table. */
export const AgentJobStatusSchema = z.enum([
  'queued',
  'running',
  'succeeded',
  'failed',
  'cancelled',
]);

export const AgentJobPrimitiveSchema = z.enum([
  'collaborative_edit',
  'execution',
]);

/**
 * This is the durable payload.  It identifies the session/primitive but does
 * not duplicate the job id, lease, Jira snapshot or source bodies.  The latter
 * are assembled into AgentJobClaimContextSchema for a single runner claim.
 */
export const CollaborativeEditAgentJobPayloadSchema = z.object({
  primitive: z.literal('collaborative_edit'),
  sessionId: NonEmptyStringSchema,
  stage: CollaborativeEditStageKindSchema,
}).strict();

export const AgentJobPayloadSchema = z.discriminatedUnion('primitive', [
  CollaborativeEditAgentJobPayloadSchema,
  ExecutionJobPayloadSchema,
]);

/** Result bodies are identified by the job route; they never echo job/session ids. */
export const AgentQuestionResultSchema = z.object({
  kind: z.literal('question'),
  question: ConversationQuestionSchema,
}).strict();

/** The server assigns proposalId when this draft is recorded. */
export const AgentProposalResultSchema = z.object({
  kind: z.literal('proposal'),
  baseRevision: JiraIssueRevisionSchema,
  patch: JiraIssuePatchSchema,
  rationale: NonEmptyStringSchema.max(20_000).optional(),
  evidence: z.array(EvidenceReferenceSchema).max(250),
}).strict();

export const AgentJobResultSchema = z.discriminatedUnion('kind', [
  AgentQuestionResultSchema,
  AgentProposalResultSchema,
  ExecutionCompletedResultSchema,
  ExecutionFailedResultSchema,
]);

/**
 * The persisted/read job intentionally has no lease.  A lease is an ephemeral
 * claim capability and is returned separately so stale workers cannot replay it
 * from a durable payload.
 */
export const AgentJobSchema = z.object({
  id: NonEmptyStringSchema,
  projectId: NonEmptyStringSchema,
  status: AgentJobStatusSchema,
  payload: AgentJobPayloadSchema,
  result: AgentJobResultSchema.nullable(),
  attempts: z.number().int().nonnegative(),
  createdAt: IsoDateTimeStringSchema,
  updatedAt: IsoDateTimeStringSchema,
}).strict();

/** Runner asks for a job; project and runner identity come from the route/auth. */
export const AgentJobClaimInputSchema = z.object({
  leaseDurationSeconds: z.number().int().min(30).max(3_600).optional(),
}).strict();

/**
 * Read-through Confluence context is deliberately a separate ephemeral type.
 * Its body is delivered to the paired runner for this claim and is not valid
 * for persistence/evidence fields.
 */
export const ConfluenceReadThroughDocumentSchema = z.object({
  reference: ConfluenceEvidenceReferenceSchema,
  title: NonEmptyStringSchema.max(1_000),
  body: NonEmptyStringSchema.max(250_000),
}).strict();

/**
 * The context sent with a claim contains N repository identities and selected
 * Confluence bodies.  It is a read-through envelope: source bodies and local
 * checkout paths never become persisted evidence or job payload.
 */
export const AgentJobClaimContextSchema = z.object({
  jiraIssue: JiraIssueSnapshotSchema,
  conversation: z.array(ConversationTurnSchema).max(500),
  repositories: z.array(RepositoryMappingIdentitySchema).max(100),
  confluenceInputs: z.array(ConfluenceReadThroughDocumentSchema).max(100),
  evidence: z.array(EvidenceReferenceSchema).max(500),
}).strict();

export const AgentJobClaimResponseSchema = z.object({
  job: AgentJobSchema,
  lease: AgentJobLeaseSchema,
  context: AgentJobClaimContextSchema,
}).strict();

/** Every mutation after claim carries the exact lease for compare-and-set fencing. */
export const AgentJobHeartbeatInputSchema = z.object({
  lease: AgentJobLeaseSchema,
  extendBySeconds: z.number().int().min(30).max(3_600).optional(),
}).strict();

export const AgentJobHeartbeatResponseSchema = z.object({
  lease: AgentJobLeaseSchema,
}).strict();

export const AgentJobCompleteInputSchema = z.object({
  lease: AgentJobLeaseSchema,
  result: AgentJobResultSchema,
}).strict();

export const AgentJobCompleteResponseSchema = z.object({
  status: z.literal('succeeded'),
  result: AgentJobResultSchema,
}).strict();

export const AgentJobFailInputSchema = z.object({
  lease: AgentJobLeaseSchema,
  error: NonEmptyStringSchema.max(20_000),
  retryable: z.boolean(),
}).strict();

export const AgentJobFailResponseSchema = z.object({
  status: z.literal('failed'),
  error: NonEmptyStringSchema.max(20_000),
  retryable: z.boolean(),
}).strict();

export type AgentJobStatus = z.infer<typeof AgentJobStatusSchema>;
export type AgentJobPrimitive = z.infer<typeof AgentJobPrimitiveSchema>;
export type AgentJobLease = z.infer<typeof AgentJobLeaseSchema>;
export type CollaborativeEditAgentJobPayload = z.infer<typeof CollaborativeEditAgentJobPayloadSchema>;
export type AgentJobPayload = z.infer<typeof AgentJobPayloadSchema>;
export type AgentQuestionResult = z.infer<typeof AgentQuestionResultSchema>;
export type AgentProposalResult = z.infer<typeof AgentProposalResultSchema>;
export type AgentJobResult = z.infer<typeof AgentJobResultSchema>;
export type AgentJob = z.infer<typeof AgentJobSchema>;
export type AgentJobClaimInput = z.infer<typeof AgentJobClaimInputSchema>;
export type ConfluenceReadThroughDocument = z.infer<typeof ConfluenceReadThroughDocumentSchema>;
export type AgentJobClaimContext = z.infer<typeof AgentJobClaimContextSchema>;
export type AgentJobClaimResponse = z.infer<typeof AgentJobClaimResponseSchema>;
export type AgentJobHeartbeatInput = z.infer<typeof AgentJobHeartbeatInputSchema>;
export type AgentJobHeartbeatResponse = z.infer<typeof AgentJobHeartbeatResponseSchema>;
export type AgentJobCompleteInput = z.infer<typeof AgentJobCompleteInputSchema>;
export type AgentJobCompleteResponse = z.infer<typeof AgentJobCompleteResponseSchema>;
export type AgentJobFailInput = z.infer<typeof AgentJobFailInputSchema>;
export type AgentJobFailResponse = z.infer<typeof AgentJobFailResponseSchema>;
