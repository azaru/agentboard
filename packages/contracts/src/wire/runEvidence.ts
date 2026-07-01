import { z } from 'zod';

const IsoDateTimeStringSchema = z.string().datetime({ offset: true });
const UnknownRecordSchema = z.record(z.unknown());
const PositiveIntegerQuerySchema = z.coerce.number().int().positive().optional();

export const ProjectRunEvidenceListQuerySchema = z.object({
  limit: PositiveIntegerQuerySchema,
}).strict();

export const ContextEvidenceKindSchema = z.enum([
  'documentation',
  'decision',
  'task',
  'repo',
  'issue',
  'pull_request',
  'artifact',
  'other',
]);

export const ContextEvidenceSchema = z.object({
  sourceKey: z.string(),
  provider: z.string(),
  integrationId: z.string().optional(),
  kind: ContextEvidenceKindSchema,
  id: z.string().optional(),
  title: z.string(),
  url: z.string().optional(),
  content: z.string(),
  score: z.number().optional(),
  rawScore: z.number().nullable().optional(),
  normalizedScore: z.number().optional(),
  scoreReasons: z.array(z.string()).optional(),
  metadata: UnknownRecordSchema.optional(),
}).strict();

export const DocumentationEvidenceSchema = z.object({
  id: z.string(),
  title: z.string(),
  url: z.string(),
  spaceKey: z.string(),
  score: z.number(),
  content: z.string(),
}).strict();

export const RunEvidenceSummarySchema = z.object({
  id: z.string(),
  projectId: z.string(),
  runId: z.string(),
  taskId: z.string(),
  sourceKeys: z.array(z.string()),
  evidenceCount: z.number().int().nonnegative(),
  documentationCount: z.number().int().nonnegative(),
  metadata: UnknownRecordSchema,
  renderedContextHash: z.string().nullable(),
  renderedContextBytes: z.number().int().nonnegative().nullable(),
  renderedContextTokensEstimate: z.number().int().nonnegative().nullable(),
  renderedContextRecordedAt: IsoDateTimeStringSchema.nullable(),
  createdAt: IsoDateTimeStringSchema,
}).strict();

export const DeliveredContextFileSchema = z.object({
  path: z.string(),
  content: z.string(),
  hash: z.string(),
  bytes: z.number().int().nonnegative(),
  tokensEstimate: z.number().int().nonnegative(),
}).strict();

export const RunEvidenceSnapshotSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  runId: z.string(),
  taskId: z.string(),
  sourceKeys: z.array(z.string()),
  evidence: z.array(ContextEvidenceSchema),
  documentation: z.array(DocumentationEvidenceSchema),
  metadata: UnknownRecordSchema,
  renderedContext: z.string().nullable(),
  renderedContextHash: z.string().nullable(),
  renderedContextBytes: z.number().int().nonnegative().nullable(),
  renderedContextTokensEstimate: z.number().int().nonnegative().nullable(),
  renderedContextRecordedAt: IsoDateTimeStringSchema.nullable(),
  deliveredContextFiles: z.array(DeliveredContextFileSchema),
  createdAt: IsoDateTimeStringSchema,
}).strict();

const DeliveredContextPayloadFileSchema = z.object({
  path: z.string(),
  content: z.string(),
}).strict();

export const DeliveredContextPayloadSchema = z.object({
  worker: z.string(),
  renderedContext: z.string(),
  files: z.array(DeliveredContextPayloadFileSchema).optional(),
}).strict();

export type ContextEvidenceKind = z.infer<typeof ContextEvidenceKindSchema>;
export type ContextEvidence = z.infer<typeof ContextEvidenceSchema>;
export type DocumentationEvidence = z.infer<typeof DocumentationEvidenceSchema>;
export type ProjectRunEvidenceListQuery = z.infer<typeof ProjectRunEvidenceListQuerySchema>;
export type RunEvidenceSummary = z.infer<typeof RunEvidenceSummarySchema>;
export type DeliveredContextFile = z.infer<typeof DeliveredContextFileSchema>;
export type RunEvidenceSnapshot = z.infer<typeof RunEvidenceSnapshotSchema>;
export type DeliveredContextPayload = z.infer<typeof DeliveredContextPayloadSchema>;
