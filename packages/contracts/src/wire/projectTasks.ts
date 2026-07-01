import { z } from 'zod';
import { RunVerificationResultSchema } from '../artifacts/verification.js';

const IsoDateTimeStringSchema = z.string().datetime({ offset: true });
const UnknownRecordSchema = z.record(z.unknown());
const QueryBooleanSchema = z.preprocess((value) => {
  if (value === undefined) return undefined;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return value;
}, z.boolean().optional());

const TaskTaskRefSchema = z.object({
  key: z.string(),
  projectId: z.string(),
}).strict();

export const TaskMetadataAutomationSourceSchema = z.object({
  provider: z.string(),
  kind: z.string(),
  value: z.string(),
}).strict();

export const TaskMetadataAutomationSchema = z.object({
  autoImplement: z.literal(true),
  source: TaskMetadataAutomationSourceSchema,
}).strict();

export const TaskMetadataSchema = z.object({
  automation: TaskMetadataAutomationSchema.optional(),
}).strict();

export const TaskMetadataFilterSchema = z.object({
  automation: z.object({
    autoImplement: z.literal(true),
  }).strict(),
}).strict();

export const TaskRunSummarySchema = z.object({
  id: z.string(),
  taskId: z.string().optional(),
  task: TaskTaskRefSchema.optional(),
  workflow: z.string(),
  dedupKey: z.string().nullable().optional(),
  status: z.string(),
  worker: z.string().nullable(),
  workflowConfig: z.unknown().optional(),
  agentProfileId: z.string().nullable().optional(),
  agentProfileSnapshot: z.unknown().optional(),
  output: z.unknown().optional(),
  error: z.string().nullable(),
  startedAt: IsoDateTimeStringSchema.nullable().optional(),
  finishedAt: IsoDateTimeStringSchema.nullable().optional(),
  createdAt: IsoDateTimeStringSchema,
}).strict();

export const ContextDocSchema = z.object({
  name: z.string(),
  version: z.number().int().positive(),
  content: z.string(),
  createdBy: z.string(),
  createdAt: IsoDateTimeStringSchema,
}).strict();

export const ContextResponseSchema = z.object({
  docs: z.array(ContextDocSchema),
}).strict();

export const CommentSchema = z.object({
  id: z.string(),
  taskId: z.string(),
  author: z.string(),
  body: z.string(),
  externalId: z.string().nullable(),
  createdAt: IsoDateTimeStringSchema,
}).strict();

const TaskBaseSchema = z.object({
  id: z.string(),
  key: z.string(),
  title: z.string(),
  description: z.string(),
  state: z.string(),
  metadata: TaskMetadataSchema,
  externalProvider: z.string().nullable(),
  externalId: z.string().nullable(),
  externalDeletedAt: IsoDateTimeStringSchema.nullable(),
  claimedBy: z.string().nullable(),
  leaseExpiresAt: IsoDateTimeStringSchema.nullable(),
  createdAt: IsoDateTimeStringSchema,
  updatedAt: IsoDateTimeStringSchema,
}).strict();

export const TaskDetailSchema = TaskBaseSchema.extend({
  context: z.array(ContextDocSchema).optional(),
  runs: z.array(TaskRunSummarySchema).optional(),
}).strict();

export const ProjectTaskDetailSchema = TaskDetailSchema.extend({
  projectId: z.string(),
}).strict();

export const ListTasksFilterSchema = z.object({
  state: z.string().optional(),
  claimedBy: z.string().optional(),
  externalProvider: z.string().optional(),
  includeDeleted: QueryBooleanSchema,
}).strict();

export const ProjectTaskCreateInputSchema = z.object({
  title: z.string({
    required_error: 'title is required',
    invalid_type_error: 'title is required',
  }),
  description: z.string().optional(),
  state: z.string().optional(),
  externalProvider: z.string().optional(),
  externalId: z.string().optional(),
  metadata: TaskMetadataSchema.optional(),
}).strict();

export const TaskMetadataUpdateInputSchema = z.object({
  metadata: TaskMetadataSchema.optional(),
}).strict();

export const TaskMoveInputSchema = z.object({
  to: z.string({
    required_error: 'to is required',
    invalid_type_error: 'to is required',
  }),
}).strict();

export const TaskChecklistItemInputSchema = z.object({
  item: z.string({
    required_error: 'item is required',
    invalid_type_error: 'item is required',
  }).trim().min(1, 'item is required'),
}).strict();

export const ClaimNextTaskInputSchema = z.object({
  state: z.string({
    required_error: 'state and worker are required',
    invalid_type_error: 'state and worker are required',
  }),
  worker: z.string({
    required_error: 'state and worker are required',
    invalid_type_error: 'state and worker are required',
  }),
  ttlSeconds: z.number().int().positive('ttlSeconds must be positive').optional(),
  source: z.string().optional(),
  metadataFilter: TaskMetadataFilterSchema.optional(),
}).strict();

export const TaskClaimInputSchema = z.object({
  worker: z.string({
    required_error: 'worker is required',
    invalid_type_error: 'worker is required',
  }),
  ttlSeconds: z.number().int().positive('ttlSeconds must be positive').optional(),
  source: z.string().optional(),
}).strict();

export const TaskReleaseInputSchema = z.object({
  worker: z.string({
    required_error: 'worker is required',
    invalid_type_error: 'worker is required',
  }),
}).strict();

export const TaskCompleteInputSchema = z.object({
  output: z.unknown().optional(),
}).strict();

export const TaskContextDocInputSchema = z.object({
  name: z.string({
    required_error: 'name, content, and createdBy are required',
    invalid_type_error: 'name, content, and createdBy are required',
  }),
  content: z.string({
    required_error: 'name, content, and createdBy are required',
    invalid_type_error: 'name, content, and createdBy are required',
  }),
  createdBy: z.string({
    required_error: 'name, content, and createdBy are required',
    invalid_type_error: 'name, content, and createdBy are required',
  }),
}).strict();

export const TaskCommentInputSchema = z.object({
  author: z.string({
    required_error: 'author and body are required',
    invalid_type_error: 'author and body are required',
  }),
  body: z.string({
    required_error: 'author and body are required',
    invalid_type_error: 'author and body are required',
  }),
  externalId: z.string().optional(),
}).strict();

export const ClarificationThreadStatusSchema = z.enum(['open', 'answered']);

export const ClarificationThreadSchema = z.object({
  threadId: z.string(),
  status: ClarificationThreadStatusSchema,
  workflow: z.string().nullable(),
  agentProfileKey: z.string().nullable(),
  audience: z.string().nullable(),
  question: z.string().nullable(),
  askedBy: z.string().nullable(),
  answeredBy: z.string().nullable(),
  openedByRunId: z.string().nullable(),
  closedByRunId: z.string().nullable(),
  askedCommentId: z.string().nullable(),
  answeredCommentId: z.string().nullable(),
  openedAt: IsoDateTimeStringSchema.nullable(),
  answeredAt: IsoDateTimeStringSchema.nullable(),
}).strict();

export const ClarificationThreadProjectionSchema = z.object({
  taskKey: z.string(),
  openThread: ClarificationThreadSchema.nullable(),
  threads: z.array(ClarificationThreadSchema),
}).strict();

export const ClarificationThreadAnswerResultSchema = z.object({
  comment: CommentSchema.nullable(),
  projection: ClarificationThreadProjectionSchema,
}).strict();

export const ClarificationThreadAnswerInputSchema = z.object({
  body: z.string({
    required_error: 'body is required',
    invalid_type_error: 'body is required',
  }).trim().min(1, 'body is required'),
  externalId: z.string().optional(),
}).strict();

export const TaskRunCreateInputSchema = z.object({
  workflow: z.string({
    required_error: 'workflow is required',
    invalid_type_error: 'workflow is required',
  }),
  workflowConfig: z.unknown().optional(),
  agentProfile: z.string().optional(),
}).strict();

export const TaskVerificationInputSchema = z.object({
  verification: RunVerificationResultSchema,
  branch: z.string().optional(),
}).strict();

export type TaskMetadataFilter = z.infer<typeof TaskMetadataFilterSchema>;
export type TaskRunSummary = z.infer<typeof TaskRunSummarySchema>;
export type TaskDetail = z.infer<typeof TaskDetailSchema>;
export type ProjectTaskDetail = z.infer<typeof ProjectTaskDetailSchema>;
export type ListTasksFilter = z.infer<typeof ListTasksFilterSchema>;
export type ProjectTaskCreateInput = z.infer<typeof ProjectTaskCreateInputSchema>;
export type TaskMetadata = z.infer<typeof TaskMetadataSchema>;
export type TaskMetadataAutomation = z.infer<typeof TaskMetadataAutomationSchema>;
export type TaskMetadataAutomationSource = z.infer<typeof TaskMetadataAutomationSourceSchema>;
export type TaskMetadataUpdateInput = z.infer<typeof TaskMetadataUpdateInputSchema>;
export type TaskMoveInput = z.infer<typeof TaskMoveInputSchema>;
export type TaskChecklistItemInput = z.infer<typeof TaskChecklistItemInputSchema>;
export type ClaimNextTaskInput = z.infer<typeof ClaimNextTaskInputSchema>;
export type TaskClaimInput = z.infer<typeof TaskClaimInputSchema>;
export type TaskReleaseInput = z.infer<typeof TaskReleaseInputSchema>;
export type TaskCompleteInput = z.infer<typeof TaskCompleteInputSchema>;
export type ContextDoc = z.infer<typeof ContextDocSchema>;
export type ContextResponse = z.infer<typeof ContextResponseSchema>;
export type TaskContextDocInput = z.infer<typeof TaskContextDocInputSchema>;
export type Comment = z.infer<typeof CommentSchema>;
export type TaskCommentInput = z.infer<typeof TaskCommentInputSchema>;
export type ClarificationThreadStatus = z.infer<typeof ClarificationThreadStatusSchema>;
export type ClarificationThread = z.infer<typeof ClarificationThreadSchema>;
export type ClarificationThreadProjection = z.infer<typeof ClarificationThreadProjectionSchema>;
export type ClarificationThreadAnswerResult = z.infer<typeof ClarificationThreadAnswerResultSchema>;
export type ClarificationThreadAnswerInput = z.infer<typeof ClarificationThreadAnswerInputSchema>;
export type TaskRunCreateInput = z.infer<typeof TaskRunCreateInputSchema>;
export type TaskVerificationInput = z.infer<typeof TaskVerificationInputSchema>;
