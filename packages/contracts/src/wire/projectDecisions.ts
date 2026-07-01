import { z } from 'zod';

const IsoDateTimeStringSchema = z.string().datetime({ offset: true });
const PositiveIntegerQuerySchema = z.coerce.number().int().positive().optional();

export const DesignDecisionStatusSchema = z.enum([
  'proposed',
  'accepted',
  'superseded',
  'deprecated',
]);

export const DesignDecisionTypeSchema = z.enum([
  'product',
  'architecture',
  'workflow',
  'adapter',
  'security',
  'operations',
]);

export const DesignDecisionSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  integrationId: z.string().nullable().optional(),
  externalId: z.string().nullable().optional(),
  key: z.string(),
  title: z.string(),
  status: DesignDecisionStatusSchema,
  decisionType: DesignDecisionTypeSchema,
  areaKeys: z.array(z.string()),
  context: z.string(),
  decision: z.string(),
  consequences: z.string(),
  constraints: z.string(),
  supersedesKey: z.string().nullable().optional(),
  sourceLinks: z.array(z.string()),
  confluencePublishKey: z.string().nullable().optional(),
  sourceUrl: z.string().nullable().optional(),
  sourceVersionNumber: z.number().nullable().optional(),
  sourceUpdatedAt: IsoDateTimeStringSchema.nullable().optional(),
  lastSyncedAt: IsoDateTimeStringSchema.nullable().optional(),
  contentHash: z.string().nullable().optional(),
  deletedAt: IsoDateTimeStringSchema.nullable().optional(),
  decidedAt: IsoDateTimeStringSchema.nullable().optional(),
  lastVerifiedAt: IsoDateTimeStringSchema.nullable().optional(),
  createdBy: z.string(),
  updatedBy: z.string(),
  createdAt: IsoDateTimeStringSchema,
  updatedAt: IsoDateTimeStringSchema,
}).strict();

export const DesignDecisionInputSchema = z.object({
  key: z.string(),
  title: z.string(),
  status: DesignDecisionStatusSchema.optional(),
  decisionType: DesignDecisionTypeSchema,
  areaKeys: z.array(z.string()).optional(),
  context: z.string().optional(),
  decision: z.string().optional(),
  consequences: z.string().optional(),
  constraints: z.string().optional(),
  supersedesKey: z.string().nullable().optional(),
  sourceLinks: z.array(z.string()).optional(),
}).strict();

export const DesignDecisionCreateInputSchema = DesignDecisionInputSchema.required({
  decisionType: true,
});

export const DesignDecisionUpdateInputSchema = DesignDecisionInputSchema.partial();

export const DesignDecisionListQuerySchema = z.object({
  query: z.string().optional(),
  area: z.string().optional(),
  status: DesignDecisionStatusSchema.optional(),
  limit: PositiveIntegerQuerySchema,
}).strict();

export type DesignDecisionStatus = z.infer<typeof DesignDecisionStatusSchema>;
export type DesignDecisionType = z.infer<typeof DesignDecisionTypeSchema>;
export type DesignDecision = z.infer<typeof DesignDecisionSchema>;
export type DesignDecisionInput = z.infer<typeof DesignDecisionInputSchema>;
export type DesignDecisionCreateInput = z.infer<typeof DesignDecisionCreateInputSchema>;
export type DesignDecisionUpdateInput = z.infer<typeof DesignDecisionUpdateInputSchema>;
export type DesignDecisionListQuery = z.infer<typeof DesignDecisionListQuerySchema>;
