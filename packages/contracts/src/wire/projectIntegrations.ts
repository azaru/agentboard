import { z } from 'zod';

const UnknownRecordSchema = z.record(z.unknown());

export const ProjectIntegrationDiscoverInputSchema = z.object({
  provider: z.string({
    required_error: 'provider is required',
    invalid_type_error: 'provider is required',
  }),
  config: UnknownRecordSchema.optional(),
  credentials: UnknownRecordSchema.nullable().optional(),
}).strict();

export const ProjectIntegrationDiscoveryResultSchema = z.object({
  provider: z.string(),
  config: UnknownRecordSchema,
  warnings: z.array(z.string()),
}).strict();

export const ProjectIntegrationCatalogInputSchema = z.object({
  provider: z.string({
    required_error: 'provider is required',
    invalid_type_error: 'provider is required',
  }),
  resource: z.string({
    required_error: 'resource is required',
    invalid_type_error: 'resource is required',
  }),
  params: UnknownRecordSchema.optional(),
  credentials: UnknownRecordSchema.nullable().optional(),
}).strict();

export const IntegrationCatalogOptionSchema = z.object({
  value: z.string(),
  label: z.string(),
  detail: z.string().optional(),
}).strict();

export const ProjectIntegrationCatalogResultSchema = z.object({
  provider: z.string(),
  resource: z.string(),
  options: z.array(IntegrationCatalogOptionSchema),
}).strict();

export type ProjectIntegrationDiscoverInput = z.infer<typeof ProjectIntegrationDiscoverInputSchema>;
export type ProjectIntegrationDiscoveryResult = z.infer<typeof ProjectIntegrationDiscoveryResultSchema>;
export type ProjectIntegrationCatalogInput = z.infer<typeof ProjectIntegrationCatalogInputSchema>;
export type IntegrationCatalogOption = z.infer<typeof IntegrationCatalogOptionSchema>;
export type ProjectIntegrationCatalogResult = z.infer<typeof ProjectIntegrationCatalogResultSchema>;
