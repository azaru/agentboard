import { describe, expect, it } from 'vitest';
import {
  ACCEPTANCE_SCHEMA_VERSION,
  ACCEPTANCE_SCHEMA_VERSION_V1,
  parseAcceptance,
  type AcceptanceSpec,
} from './acceptance.js';
import { ValidationError } from './errors.js';

function expectValidationPath(input: unknown, path: string): void {
  try {
    parseAcceptance(input);
    throw new Error('Expected parseAcceptance to throw');
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).errors[0]).toContain(path);
  }
}

describe('parseAcceptance', () => {
  it('parses command, test, and manual check criteria', () => {
    const spec = parseAcceptance(JSON.stringify({
      schemaVersion: ACCEPTANCE_SCHEMA_VERSION,
      criteria: [
        {
          id: 'run-build',
          description: 'Build completes successfully.',
          check: { type: 'command', command: 'pnpm build' },
        },
        {
          id: 'unit-tests',
          description: 'Unit tests pass.',
          check: { type: 'test', name: 'core acceptance tests' },
        },
        {
          id: 'review-copy',
          description: 'A reviewer confirms the generated copy.',
          check: { type: 'manual', instructions: 'Inspect the clarification artifact.' },
        },
      ],
    })) satisfies AcceptanceSpec;

    expect(spec.criteria.map(criterion => criterion.check.type)).toEqual(['command', 'test', 'manual']);
  });

  it('keeps schemaVersion 1 valid for existing acceptance artifacts', () => {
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

  it('rejects the wrong schemaVersion with the schemaVersion path', () => {
    expectValidationPath({
      schemaVersion: ACCEPTANCE_SCHEMA_VERSION + 1,
      criteria: [
        {
          id: 'run-build',
          description: 'Build completes successfully.',
          check: { type: 'command', command: 'pnpm build' },
        },
      ],
    }, 'schemaVersion');
  });

  it('rejects empty criteria with the criteria path', () => {
    expectValidationPath({
      schemaVersion: ACCEPTANCE_SCHEMA_VERSION,
      criteria: [],
    }, 'criteria');
  });

  it('rejects duplicate criterion ids with the duplicate id path', () => {
    expectValidationPath({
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
    }, 'criteria[1].id');
  });

  it('rejects malformed checks with the missing check field path', () => {
    expectValidationPath({
      schemaVersion: ACCEPTANCE_SCHEMA_VERSION,
      criteria: [
        {
          id: 'run-build',
          description: 'Build completes successfully.',
          check: { type: 'command' },
        },
      ],
    }, 'criteria[0].check.command');
  });

  it('rejects missing required criterion fields with the missing field path', () => {
    expectValidationPath({
      schemaVersion: ACCEPTANCE_SCHEMA_VERSION,
      criteria: [
        {
          id: 'run-build',
          check: { type: 'command', command: 'pnpm build' },
        },
      ],
    }, 'criteria[0].description');
  });
});
