import { z } from 'zod';
import { ValidationError } from './errors.js';

export const TECHNICAL_SCOPE_SCHEMA_VERSION = 1;

const NonEmptyString = z.string().trim().min(1);

const AffectedRepoSchema = z.object({
  repo: NonEmptyString,
  reason: NonEmptyString,
  confidence: z.enum(['low', 'medium', 'high']),
}).strict();

const ComponentSchema = z.object({
  repo: NonEmptyString,
  pathGlob: NonEmptyString,
  type: NonEmptyString,
}).strict();

const VerificationPlanItemSchema = z.object({
  acceptanceId: NonEmptyString,
  repo: NonEmptyString.optional(),
  command: NonEmptyString.optional(),
  notes: NonEmptyString.optional(),
}).strict();

const TechnicalScopeSchema = z.object({
  schemaVersion: z.literal(TECHNICAL_SCOPE_SCHEMA_VERSION),
  affectedRepos: z.array(AffectedRepoSchema).nonempty(),
  components: z.array(ComponentSchema).nonempty(),
  owners: z.array(NonEmptyString),
  reviewers: z.array(NonEmptyString),
  risks: z.array(NonEmptyString),
  noGoZones: z.array(NonEmptyString),
  verificationPlan: z.array(VerificationPlanItemSchema).nonempty(),
  implementationNotes: NonEmptyString,
}).strict().superRefine((scope, ctx) => {
  const repos = new Set(scope.affectedRepos.map(item => item.repo));
  for (const [index, component] of scope.components.entries()) {
    if (!repos.has(component.repo)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Component repo '${component.repo}' is not listed in affectedRepos`,
        path: ['components', index, 'repo'],
      });
    }
  }

  const planRepos = new Set(
    scope.verificationPlan
      .map(item => item.repo)
      .filter((repo): repo is string => typeof repo === 'string' && repo.length > 0),
  );
  for (const [index, repo] of scope.affectedRepos.entries()) {
    if (!planRepos.has(repo.repo)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `verificationPlan must cover affected repo '${repo.repo}'`,
        path: ['affectedRepos', index, 'repo'],
      });
    }
  }
});

export type TechnicalScope = z.infer<typeof TechnicalScopeSchema>;

function formatFieldPath(path: Array<string | number>): string {
  return path.reduce<string>((result, part) => {
    if (typeof part === 'number') return `${result}[${part}]`;
    return result ? `${result}.${part}` : part;
  }, '');
}

export function parseTechnicalScope(input: unknown): TechnicalScope {
  let value = input;
  if (typeof input === 'string') {
    try {
      value = JSON.parse(input) as unknown;
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      throw new ValidationError(`Invalid technical-scope JSON: ${message}`, ['technical-scope']);
    }
  }

  const parsed = TechnicalScopeSchema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    const fieldPath = formatFieldPath(issue.path);
    throw new ValidationError(issue.message, [fieldPath]);
  }

  return parsed.data;
}

export function validateTechnicalScopeAcceptanceRefs(
  scope: TechnicalScope,
  acceptanceIds: Iterable<string>,
): void {
  const ids = new Set(acceptanceIds);
  for (const [index, item] of scope.verificationPlan.entries()) {
    if (!ids.has(item.acceptanceId)) {
      throw new ValidationError(
        `technical-scope verificationPlan references unknown acceptance id '${item.acceptanceId}'`,
        [`verificationPlan[${index}].acceptanceId`],
      );
    }
  }
}
