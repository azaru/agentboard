import { z } from 'zod';
import {
  DocumentationSyncIssueSchema,
  DocumentationSyncIssueSeveritySchema,
  DocumentationSyncIssueSourceTypeSchema,
} from './projectDocumentation.js';

const IsoDateTimeStringSchema = z.string().datetime({ offset: true });
const NonNegativeIntSchema = z.number().int().nonnegative();
const NonNegativeNumberSchema = z.number().nonnegative();
const RatioSchema = z.number().min(0).max(1);
const UnknownRecordSchema = z.record(z.unknown());
const PositiveIntegerQuerySchema = z.coerce.number().int().positive().optional();

export const ProjectDashboardQuerySchema = z.object({
  windowDays: PositiveIntegerQuerySchema,
}).strict();

export const ProjectWaitingOnHumanAgeSchema = z.object({
  openCount: NonNegativeIntSchema,
  p50Seconds: NonNegativeNumberSchema.nullable(),
  p95Seconds: NonNegativeNumberSchema.nullable(),
}).strict();

export const ProjectMetricsSchema = z.object({
  windowDays: z.number().positive(),
  generatedAt: IsoDateTimeStringSchema,
  runsTotal: NonNegativeIntSchema,
  runsReachedPr: NonNegativeIntSchema,
  runToPrRate: RatioSchema.nullable(),
  prsTotal: NonNegativeIntSchema,
  prsVerifiedGreen: NonNegativeIntSchema.nullable(),
  verifyPassRate: RatioSchema.nullable(),
  reopens: NonNegativeIntSchema,
  clarifyToPrMedianSeconds: NonNegativeNumberSchema.nullable(),
  waitingOnHumanAge: ProjectWaitingOnHumanAgeSchema,
}).strict();

export const OutboxIssueKindSchema = z.enum([
  'comment_mirror',
  'documentation_publish',
  'semantic_memory',
  'pr_open',
  'work_item_transition',
]);

export const ProjectOutboxIssuesQuerySchema = z.object({
  limit: PositiveIntegerQuerySchema,
}).strict();

export const ProjectOutboxIssueRetryInputSchema = z.object({
  kind: OutboxIssueKindSchema,
}).strict();

export const OutboxIssueSchema = z.object({
  id: z.string(),
  kind: OutboxIssueKindSchema,
  projectId: z.string(),
  provider: z.string().nullable(),
  integrationId: z.string().nullable(),
  taskId: z.string().nullable(),
  attempts: NonNegativeIntSchema,
  lastError: z.string().nullable(),
  createdAt: IsoDateTimeStringSchema,
  updatedAt: IsoDateTimeStringSchema,
}).strict();

export const ProjectDashboardTaskStateCountSchema = z.object({
  state: z.string(),
  count: NonNegativeIntSchema,
}).strict();

export const ProjectDashboardClarificationSchema = z.object({
  projectId: z.string(),
  taskId: z.string(),
  taskKey: z.string(),
  taskTitle: z.string(),
  state: z.string(),
  threadId: z.string(),
  openedRunId: z.string().nullable(),
  runId: z.string().nullable(),
  workflow: z.string().nullable(),
  question: z.string().nullable(),
  audience: z.string().nullable(),
  requiredRole: z.string().nullable(),
  expectedOwner: z.string(),
  openedAt: IsoDateTimeStringSchema,
  ageSeconds: NonNegativeNumberSchema,
  warnAfterSeconds: NonNegativeNumberSchema.nullable(),
  escalateAfterSeconds: NonNegativeNumberSchema.nullable(),
  warnAt: IsoDateTimeStringSchema.nullable(),
  escalateAt: IsoDateTimeStringSchema.nullable(),
  status: z.string(),
  notifyComment: z.boolean(),
  notifyMessage: z.string().nullable(),
}).strict();

export const ProjectDashboardRecentRunSchema = z.object({
  id: z.string(),
  taskKey: z.string(),
  workflow: z.string(),
  status: z.string(),
  worker: z.string().nullable(),
  agentProfile: z.string().nullable(),
  error: z.string().nullable(),
  createdAt: IsoDateTimeStringSchema,
  finishedAt: IsoDateTimeStringSchema.nullable(),
}).strict();

export const ProjectDashboardVerifyFailureSchema = z.object({
  id: z.string(),
  taskId: z.string().nullable(),
  runId: z.string().nullable(),
  occurredAt: IsoDateTimeStringSchema,
  actor: z.string(),
  payload: UnknownRecordSchema,
}).strict();

export const ProjectDashboardSyncIssueSourceTypeSchema = DocumentationSyncIssueSourceTypeSchema;
export const ProjectDashboardSyncIssueSeveritySchema = DocumentationSyncIssueSeveritySchema;
export const ProjectDashboardSyncIssueSchema = DocumentationSyncIssueSchema;

export const ProjectDashboardSchema = z.object({
  projectId: z.string(),
  generatedAt: IsoDateTimeStringSchema,
  metrics: ProjectMetricsSchema,
  taskStateCounts: z.array(ProjectDashboardTaskStateCountSchema),
  openClarifications: z.array(ProjectDashboardClarificationSchema),
  recentRuns: z.array(ProjectDashboardRecentRunSchema),
  verifyFailures: z.array(ProjectDashboardVerifyFailureSchema),
  outboxIssues: z.array(OutboxIssueSchema),
  syncIssues: z.array(ProjectDashboardSyncIssueSchema),
}).strict();

export type ProjectWaitingOnHumanAge = z.infer<typeof ProjectWaitingOnHumanAgeSchema>;
export type ProjectDashboardQuery = z.infer<typeof ProjectDashboardQuerySchema>;
export type ProjectMetrics = z.infer<typeof ProjectMetricsSchema>;
export type OutboxIssueKind = z.infer<typeof OutboxIssueKindSchema>;
export type ProjectOutboxIssuesQuery = z.infer<typeof ProjectOutboxIssuesQuerySchema>;
export type ProjectOutboxIssueRetryInput = z.infer<typeof ProjectOutboxIssueRetryInputSchema>;
export type OutboxIssue = z.infer<typeof OutboxIssueSchema>;
export type ProjectDashboardTaskStateCount = z.infer<typeof ProjectDashboardTaskStateCountSchema>;
export type ProjectDashboardClarification = z.infer<typeof ProjectDashboardClarificationSchema>;
export type ProjectDashboardRecentRun = z.infer<typeof ProjectDashboardRecentRunSchema>;
export type ProjectDashboardVerifyFailure = z.infer<typeof ProjectDashboardVerifyFailureSchema>;
export type ProjectDashboardSyncIssueSourceType = z.infer<typeof ProjectDashboardSyncIssueSourceTypeSchema>;
export type ProjectDashboardSyncIssueSeverity = z.infer<typeof ProjectDashboardSyncIssueSeveritySchema>;
export type ProjectDashboardSyncIssue = z.infer<typeof ProjectDashboardSyncIssueSchema>;
export type ProjectDashboard = z.infer<typeof ProjectDashboardSchema>;
