import { z } from 'zod';
import {
  IsoDateTimeStringSchema,
  NonEmptyStringSchema,
} from './common.js';
import {
  JiraIssueIdentitySchema,
  JiraIssueLocatorSchema,
  JiraIssueRevisionSchema,
} from './jira.js';
import {
  RepositoryEvidenceReferenceSchema,
  RepositoryIdentitySchema,
} from './repositories.js';

export const ExecutionStageKindSchema = z.literal('implementation');

export const ExecutionSessionStatusSchema = z.enum([
  'queued',
  'running',
  'verifying',
  'completed',
  'failed',
]);

export const ExecutionSessionSchema = z.object({
  id: NonEmptyStringSchema,
  projectId: NonEmptyStringSchema,
  stage: ExecutionStageKindSchema,
  status: ExecutionSessionStatusSchema,
  jiraIssue: JiraIssueIdentitySchema,
  jiraRevision: JiraIssueRevisionSchema,
  activeJobId: NonEmptyStringSchema.nullable(),
  createdAt: IsoDateTimeStringSchema,
  updatedAt: IsoDateTimeStringSchema,
}).strict();

export const CreateExecutionSessionInputSchema = z.object({
  stage: ExecutionStageKindSchema,
  jiraIssue: JiraIssueLocatorSchema,
  idempotencyKey: NonEmptyStringSchema.max(255),
}).strict();

/**
 * Durable job input contains only the subject and primitive.  Jira snapshots,
 * conversation and Confluence bodies are supplied in the ephemeral claim
 * context, never persisted as job payload.
 */
export const ExecutionJobPayloadSchema = z.object({
  primitive: z.literal('execution'),
  sessionId: NonEmptyStringSchema,
  stage: ExecutionStageKindSchema,
}).strict();

export const ExecutionCommitSchema = z.object({
  branch: NonEmptyStringSchema,
  sha: NonEmptyStringSchema,
  baseBranch: NonEmptyStringSchema.optional(),
}).strict();

export const ExecutionPullRequestSchema = z.object({
  number: z.number().int().positive().optional(),
  url: z.string().url(),
}).strict();

/** One delivery can be produced for each mapped repository. */
export const ExecutionDeliverySchema = z.object({
  repository: RepositoryIdentitySchema,
  commit: ExecutionCommitSchema,
  pullRequest: ExecutionPullRequestSchema.optional(),
  evidence: z.array(RepositoryEvidenceReferenceSchema).max(250),
}).strict().superRefine((delivery, context) => {
  const mismatched = delivery.evidence.find((evidence) =>
    evidence.repository.repositoryId !== delivery.repository.repositoryId ||
    evidence.repository.fullName !== delivery.repository.fullName,
  );
  if (mismatched) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['evidence'],
      message: 'Execution delivery evidence must belong to the delivery repository',
    });
  }
});

export const ExecutionCompletedResultSchema = z.object({
  kind: z.literal('execution_completed'),
  summary: NonEmptyStringSchema.optional(),
  deliveries: z.array(ExecutionDeliverySchema).max(100),
}).strict();

export const ExecutionFailedResultSchema = z.object({
  kind: z.literal('execution_failed'),
  error: NonEmptyStringSchema.max(20_000),
  retryable: z.boolean(),
}).strict();

export const ExecutionJobResultSchema = z.discriminatedUnion('kind', [
  ExecutionCompletedResultSchema,
  ExecutionFailedResultSchema,
]);

export type ExecutionStageKind = z.infer<typeof ExecutionStageKindSchema>;
export type ExecutionSessionStatus = z.infer<typeof ExecutionSessionStatusSchema>;
export type ExecutionSession = z.infer<typeof ExecutionSessionSchema>;
export type CreateExecutionSessionInput = z.infer<typeof CreateExecutionSessionInputSchema>;
export type ExecutionJobPayload = z.infer<typeof ExecutionJobPayloadSchema>;
export type ExecutionCommit = z.infer<typeof ExecutionCommitSchema>;
export type ExecutionPullRequest = z.infer<typeof ExecutionPullRequestSchema>;
export type ExecutionDelivery = z.infer<typeof ExecutionDeliverySchema>;
export type ExecutionCompletedResult = z.infer<typeof ExecutionCompletedResultSchema>;
export type ExecutionFailedResult = z.infer<typeof ExecutionFailedResultSchema>;
export type ExecutionJobResult = z.infer<typeof ExecutionJobResultSchema>;
