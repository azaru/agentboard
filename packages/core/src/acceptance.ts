import { z } from 'zod';
import { ValidationError } from './errors.js';

export const ACCEPTANCE_SCHEMA_VERSION = 1;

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

const AcceptanceCriterionSchema = z.object({
  id: z.string(),
  description: z.string(),
  check: AcceptanceCheckSchema,
}).strict();

const AcceptanceSpecSchema = z.object({
  schemaVersion: z.literal(ACCEPTANCE_SCHEMA_VERSION),
  criteria: z.array(AcceptanceCriterionSchema).nonempty(),
}).strict().superRefine((spec, ctx) => {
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

export type AcceptanceCriterion = z.infer<typeof AcceptanceCriterionSchema>;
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
