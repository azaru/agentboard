import { z } from 'zod';
import { RunVerificationResultSchema } from '../artifacts/verification.js';
import {
  CommentSchema,
  ContextDocSchema,
  ProjectTaskDetailSchema,
  TaskRunSummarySchema,
} from './projectTasks.js';
import {
  ContextEvidenceSchema,
  DocumentationEvidenceSchema,
} from './runEvidence.js';

const IsoDateTimeStringSchema = z.string().datetime({ offset: true });
const NonNegativeNumberSchema = z.number().nonnegative();

export const RunTaskRefSchema = z.object({
  key: z.string(),
  projectId: z.string(),
}).strict();

export const RunStatusSchema = z.enum([
  'pending',
  'running',
  'succeeded',
  'failed',
  'waiting_on_human',
  'cancelled',
]);

export const FinishRunStatusSchema = z.enum([
  'succeeded',
  'failed',
  'waiting_on_human',
]);

export const RunListQuerySchema = z.object({
  status: RunStatusSchema.optional(),
  workflow: z.string().optional(),
  task: z.string().optional(),
  project: z.string().optional(),
}).strict();

export const RunStartInputSchema = z.object({
  worker: z.string({
    required_error: 'worker is required',
    invalid_type_error: 'worker is required',
  }),
}).strict();

export const RunUsageTokensSchema = z.object({
  input: NonNegativeNumberSchema.optional(),
  output: NonNegativeNumberSchema.optional(),
  total: NonNegativeNumberSchema.optional(),
}).strict();

export const RunUsageSchema = z.object({
  tokens: RunUsageTokensSchema.optional(),
  latencyMs: NonNegativeNumberSchema.optional(),
  source: z.string().trim().min(1).optional(),
}).strict();

export const RunDetailSchema = z.object({
  id: z.string(),
  taskId: z.string(),
  task: RunTaskRefSchema.optional(),
  workflow: z.string(),
  dedupKey: z.string().nullable().optional(),
  status: RunStatusSchema,
  worker: z.string().nullable(),
  workflowConfig: z.unknown(),
  agentProfileId: z.string().nullable().optional(),
  agentProfileSnapshot: z.unknown().optional(),
  output: z.unknown().optional(),
  error: z.string().nullable(),
  startedAt: IsoDateTimeStringSchema.nullable().optional(),
  finishedAt: IsoDateTimeStringSchema.nullable().optional(),
  createdAt: IsoDateTimeStringSchema,
}).strict();

export const PendingRunSchema = z.object({
  id: z.string(),
  taskId: z.string(),
  task: RunTaskRefSchema,
  workflow: z.string(),
  workflowConfig: z.unknown(),
  agentProfileId: z.string().nullable().optional(),
  agentProfileSnapshot: z.unknown().optional(),
  status: z.string(),
  dedupKey: z.string().nullable().optional(),
  worker: z.string().nullable().optional(),
  output: z.unknown().optional(),
  error: z.string().nullable().optional(),
  startedAt: IsoDateTimeStringSchema.nullable().optional(),
  finishedAt: IsoDateTimeStringSchema.nullable().optional(),
  createdAt: IsoDateTimeStringSchema.optional(),
}).strict();

export const FinishRunArtifactSchema = z.object({
  name: z.string(),
  content: z.string(),
  mimeType: z.string().optional(),
}).strict();

export const FinishRunCommentSchema = z.object({
  body: z.string(),
}).strict();

export const FinishRunHeadSchema = z.object({
  branch: z.string(),
  sha: z.string(),
  remoteUrl: z.string().optional(),
  baseBranch: z.string().optional(),
}).strict();

export const FinishRunPayloadSchema = z.object({
  worker: z.string(),
  status: FinishRunStatusSchema,
  output: z.unknown().optional(),
  usage: RunUsageSchema.optional(),
  error: z.string().optional(),
  artifacts: z.array(FinishRunArtifactSchema).optional(),
  comments: z.array(FinishRunCommentSchema).optional(),
  head: FinishRunHeadSchema.optional(),
  verification: RunVerificationResultSchema.optional(),
}).strict();

export const WorkItemSchema = z.object({
  run: RunDetailSchema,
  task: ProjectTaskDetailSchema,
  workflowConfig: z.unknown(),
  agentProfileSnapshot: z.unknown(),
  contextDocs: z.array(ContextDocSchema),
  contextEvidence: z.array(ContextEvidenceSchema),
  documentation: z.array(DocumentationEvidenceSchema),
  comments: z.array(CommentSchema),
  conversation: z.array(CommentSchema),
  previousRuns: z.array(TaskRunSummarySchema),
}).strict();

export type RunTaskRef = z.infer<typeof RunTaskRefSchema>;
export type RunStatus = z.infer<typeof RunStatusSchema>;
export type FinishRunStatus = z.infer<typeof FinishRunStatusSchema>;
export type RunListQuery = z.infer<typeof RunListQuerySchema>;
export type RunStartInput = z.infer<typeof RunStartInputSchema>;
export type RunUsageTokens = z.infer<typeof RunUsageTokensSchema>;
export type RunUsage = z.infer<typeof RunUsageSchema>;
export type RunDetail = z.infer<typeof RunDetailSchema>;
export type PendingRun = z.infer<typeof PendingRunSchema>;
export type FinishRunArtifact = z.infer<typeof FinishRunArtifactSchema>;
export type FinishRunComment = z.infer<typeof FinishRunCommentSchema>;
export type FinishRunHead = z.infer<typeof FinishRunHeadSchema>;
export type FinishRunPayload = z.infer<typeof FinishRunPayloadSchema>;
export type WorkItem = z.infer<typeof WorkItemSchema>;
