import { describe, expect, it } from 'vitest';
import {
  ACCEPTANCE_SCHEMA_VERSION,
  ACCEPTANCE_SCHEMA_VERSION_V1,
  AcceptanceSpecSchema,
  parseAcceptance,
} from './acceptance.js';

describe('AcceptanceSpecSchema', () => {
  it('parses schemaVersion 2 repo-scoped criteria', () => {
    const spec = parseAcceptance({
      schemaVersion: ACCEPTANCE_SCHEMA_VERSION,
      criteria: [
        {
          id: 'api-tests',
          description: 'API tests pass.',
          repo: 'api',
          cwd: 'packages/api',
          scope: 'service',
          check: { type: 'command', command: 'pnpm test' },
        },
      ],
    });

    expect(spec.criteria[0]).toMatchObject({
      repo: 'api',
      cwd: 'packages/api',
      scope: 'service',
    });
  });

  it('keeps schemaVersion 1 valid', () => {
    const spec = parseAcceptance({
      schemaVersion: ACCEPTANCE_SCHEMA_VERSION_V1,
      criteria: [
        {
          id: 'run-build',
          description: 'Build completes successfully.',
          check: { type: 'command', command: 'pnpm build' },
        },
      ],
    });

    expect(spec.schemaVersion).toBe(ACCEPTANCE_SCHEMA_VERSION_V1);
  });

  it('rejects duplicate criterion ids', () => {
    const parsed = AcceptanceSpecSchema.safeParse({
      schemaVersion: ACCEPTANCE_SCHEMA_VERSION,
      criteria: [
        {
          id: 'same-id',
          description: 'First criterion.',
          check: { type: 'manual' },
        },
        {
          id: 'same-id',
          description: 'Second criterion.',
          check: { type: 'manual' },
        },
      ],
    });

    expect(parsed.success).toBe(false);
    if (parsed.success) {
      return;
    }
    expect(parsed.error.issues[0]?.path).toEqual(['criteria', 1, 'id']);
  });
});
