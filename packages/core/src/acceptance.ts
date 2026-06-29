import { z } from 'zod';
import { ValidationError } from './errors.js';

export const ACCEPTANCE_SCHEMA_VERSION_V1 = 1;
export const ACCEPTANCE_SCHEMA_VERSION = 2;

const AcceptanceCheckSchema = z.discriminatedUnion('type', [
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

const AcceptanceCriterionV1Schema = z.object({
  id: z.string(),
  description: z.string(),
  check: AcceptanceCheckSchema,
}).strict();

const AcceptanceCriterionV2Schema = AcceptanceCriterionV1Schema.extend({
  repo: z.string().trim().min(1).optional(),
  cwd: z.string().trim().min(1).optional(),
  scope: z.string().trim().min(1).optional(),
}).strict();

const AcceptanceSpecV1Schema = z.object({
  schemaVersion: z.literal(ACCEPTANCE_SCHEMA_VERSION_V1),
  criteria: z.array(AcceptanceCriterionV1Schema).nonempty(),
}).strict();

const AcceptanceSpecV2Schema = z.object({
  schemaVersion: z.literal(ACCEPTANCE_SCHEMA_VERSION),
  criteria: z.array(AcceptanceCriterionV2Schema).nonempty(),
}).strict();

const AcceptanceSpecSchema = z.discriminatedUnion('schemaVersion', [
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

export type AcceptanceCriterion = z.infer<typeof AcceptanceCriterionV1Schema> | z.infer<typeof AcceptanceCriterionV2Schema>;
export type AcceptanceSpec = z.infer<typeof AcceptanceSpecSchema>;

function formatFieldPath(path: Array<string | number>): string {
  return path.reduce<string>((result, part) => {
    if (typeof part === 'number') return `${result}[${part}]`;
    return result ? `${result}.${part}` : part;
  }, '');
}

export function parseAcceptance(input: unknown): AcceptanceSpec {
  let value = input;
  if (typeof input === 'string') {
    try {
      value = JSON.parse(input) as unknown;
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      throw new ValidationError(`Invalid acceptance JSON: ${message}`, ['acceptance']);
    }
  }

  const parsed = AcceptanceSpecSchema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    const fieldPath = formatFieldPath(issue.path);
    throw new ValidationError(issue.message, [fieldPath]);
  }

  return parsed.data;
}
