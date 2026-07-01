import { z } from 'zod';

const IsoDateTimeStringSchema = z.string().datetime({ offset: true });
const UnknownRecordSchema = z.record(z.unknown());
const PositiveIntegerQuerySchema = z.coerce.number().int().positive().optional();
const QueryBooleanSchema = z.preprocess((value) => {
  if (value === undefined) return undefined;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return value;
}, z.boolean().optional());

export const ProjectDocumentationSearchQuerySchema = z.object({
  query: z.string().optional(),
  limit: PositiveIntegerQuerySchema,
}).strict();

export const ProjectMemorySyncIssuesQuerySchema = z.object({
  includeResolved: QueryBooleanSchema,
  limit: PositiveIntegerQuerySchema,
}).strict();

export const DocumentationDocumentSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  integrationId: z.string(),
  externalId: z.string(),
  spaceKey: z.string(),
  title: z.string(),
  url: z.string(),
  labels: z.array(z.string()),
  versionNumber: z.number(),
  sourceUpdatedAt: IsoDateTimeStringSchema.nullable().optional(),
  bodyStorage: z.string(),
  bodyMarkdown: z.string(),
  metadata: UnknownRecordSchema,
  deletedAt: IsoDateTimeStringSchema.nullable().optional(),
  publishKey: z.string().nullable().optional(),
  createdAt: IsoDateTimeStringSchema,
  updatedAt: IsoDateTimeStringSchema,
}).strict();

export const DocumentationSearchResultSchema = z.object({
  id: z.string(),
  title: z.string(),
  url: z.string(),
  spaceKey: z.string(),
  score: z.number(),
  content: z.string(),
}).strict();

export const DocumentationSyncIssueSourceTypeSchema = z.enum([
  'documentation',
  'decision',
]);

export const DocumentationSyncIssueSeveritySchema = z.enum(['warning', 'error']);

export const DocumentationSyncIssueSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  integrationId: z.string(),
  externalId: z.string(),
  sourceType: DocumentationSyncIssueSourceTypeSchema,
  severity: DocumentationSyncIssueSeveritySchema,
  message: z.string(),
  details: UnknownRecordSchema,
  lastSeenAt: IsoDateTimeStringSchema,
  resolvedAt: IsoDateTimeStringSchema.nullable().optional(),
  createdAt: IsoDateTimeStringSchema,
  updatedAt: IsoDateTimeStringSchema,
}).strict();

export type DocumentationDocument = z.infer<typeof DocumentationDocumentSchema>;
export type DocumentationSearchResult = z.infer<typeof DocumentationSearchResultSchema>;
export type ProjectDocumentationSearchQuery = z.infer<typeof ProjectDocumentationSearchQuerySchema>;
export type ProjectMemorySyncIssuesQuery = z.infer<typeof ProjectMemorySyncIssuesQuerySchema>;
export type DocumentationSyncIssueSourceType = z.infer<typeof DocumentationSyncIssueSourceTypeSchema>;
export type DocumentationSyncIssueSeverity = z.infer<typeof DocumentationSyncIssueSeveritySchema>;
export type DocumentationSyncIssue = z.infer<typeof DocumentationSyncIssueSchema>;
