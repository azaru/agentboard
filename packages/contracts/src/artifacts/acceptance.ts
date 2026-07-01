import { z } from 'zod';

export const ACCEPTANCE_SCHEMA_VERSION_V1 = 1;
export const ACCEPTANCE_SCHEMA_VERSION = 2;

export const AcceptanceCheckSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('command'),
    command: z.string(),
  }).strict(),
  z.object({
    type: z.literal('test'),
    name: z.string(),
  }).strict(),
  z.object({
    type: z.literal('manual'),
    instructions: z.string().optional(),
  }).strict(),
]);

export const AcceptanceCriterionV1Schema = z.object({
  id: z.string(),
  description: z.string(),
  check: AcceptanceCheckSchema,
}).strict();

export const AcceptanceCriterionV2Schema = AcceptanceCriterionV1Schema.extend({
  repo: z.string().trim().min(1).optional(),
  cwd: z.string().trim().min(1).optional(),
  scope: z.string().trim().min(1).optional(),
}).strict();

export const AcceptanceSpecV1Schema = z.object({
  schemaVersion: z.literal(ACCEPTANCE_SCHEMA_VERSION_V1),
  criteria: z.array(AcceptanceCriterionV1Schema).nonempty(),
}).strict();

export const AcceptanceSpecV2Schema = z.object({
  schemaVersion: z.literal(ACCEPTANCE_SCHEMA_VERSION),
  criteria: z.array(AcceptanceCriterionV2Schema).nonempty(),
}).strict();

export const AcceptanceSpecSchema = z.discriminatedUnion('schemaVersion', [
  AcceptanceSpecV1Schema,
  AcceptanceSpecV2Schema,
]).superRefine((spec, ctx) => {
  const seen = new Map<string, number>();
  spec.criteria.forEach((criterion, index) => {
    const firstIndex = seen.get(criterion.id);
    if (firstIndex !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Duplicate acceptance criterion id '${criterion.id}'`,
        path: ['criteria', index, 'id'],
      });
      return;
    }
    seen.set(criterion.id, index);
  });
});

export type AcceptanceCheck = z.infer<typeof AcceptanceCheckSchema>;
export type AcceptanceCriterionV1 = z.infer<typeof AcceptanceCriterionV1Schema>;
export type AcceptanceCriterionV2 = z.infer<typeof AcceptanceCriterionV2Schema>;
export type AcceptanceCriterion = AcceptanceCriterionV1 | AcceptanceCriterionV2;
export type AcceptanceSpecV1 = z.infer<typeof AcceptanceSpecV1Schema>;
export type AcceptanceSpecV2 = z.infer<typeof AcceptanceSpecV2Schema>;
export type AcceptanceSpec = z.infer<typeof AcceptanceSpecSchema>;

export function parseAcceptance(input: unknown): AcceptanceSpec {
  const value = typeof input === 'string' ? JSON.parse(input) as unknown : input;
  return AcceptanceSpecSchema.parse(value);
}
