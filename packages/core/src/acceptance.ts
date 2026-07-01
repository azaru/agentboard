import {
  ACCEPTANCE_SCHEMA_VERSION,
  ACCEPTANCE_SCHEMA_VERSION_V1,
  AcceptanceSpecSchema,
  type AcceptanceCriterion,
  type AcceptanceSpec,
} from '@agentboard/contracts';
import { ValidationError } from './errors.js';

export {
  ACCEPTANCE_SCHEMA_VERSION,
  ACCEPTANCE_SCHEMA_VERSION_V1,
  type AcceptanceCriterion,
  type AcceptanceSpec,
};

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
