import { z } from 'zod';

const IsoDateTimeStringSchema = z.string().datetime({ offset: true });
const UnknownRecordSchema = z.record(z.unknown());

/** Public project read model. Project workflow configuration is not part of the contract. */
export const ProjectSummarySchema = z.object({
  id: z.string(),
  organizationId: z.string(),
  slug: z.string(),
  name: z.string(),
  createdAt: IsoDateTimeStringSchema,
  updatedAt: IsoDateTimeStringSchema,
}).strict();

export const ProjectIntegrationSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  provider: z.string(),
  name: z.string(),
  config: UnknownRecordSchema,
  credentialsRef: z.string().nullable().optional(),
  hasCredentials: z.boolean(),
  enabled: z.boolean(),
  createdAt: IsoDateTimeStringSchema.optional(),
  updatedAt: IsoDateTimeStringSchema.optional(),
}).strict();

export const ProjectIntegrationCreateInputSchema = z.object({
  provider: z.string({
    required_error: 'integration provider is required',
    invalid_type_error: 'integration provider is required',
  }),
  name: z.string().optional(),
  config: UnknownRecordSchema.optional(),
  credentialsRef: z.string().optional(),
  credentials: UnknownRecordSchema.optional(),
  enabled: z.boolean().optional(),
}).strict();

export const ProjectIntegrationUpdateInputSchema = z.object({
  name: z.string().optional(),
  config: UnknownRecordSchema.optional(),
  credentialsRef: z.string().nullable().optional(),
  credentials: UnknownRecordSchema.nullable().optional(),
  enabled: z.boolean().optional(),
}).strict();

export const ProjectCreateInputSchema = z.object({
  name: z.string({
    required_error: 'name is required',
    invalid_type_error: 'name is required',
  }),
  slug: z.string().optional(),
  integrations: z.array(ProjectIntegrationCreateInputSchema).optional(),
}).strict();

export const ProjectCreateResponseSchema = z.object({
  project: ProjectSummarySchema,
  integrations: z.array(ProjectIntegrationSchema),
}).strict();

export type ProjectSummary = z.infer<typeof ProjectSummarySchema>;
export type ProjectIntegration = z.infer<typeof ProjectIntegrationSchema>;
export type ProjectIntegrationCreateInput = z.infer<typeof ProjectIntegrationCreateInputSchema>;
export type ProjectIntegrationUpdateInput = z.infer<typeof ProjectIntegrationUpdateInputSchema>;
export type ProjectCreateInput = z.infer<typeof ProjectCreateInputSchema>;
export type ProjectCreateResponse = z.infer<typeof ProjectCreateResponseSchema>;
