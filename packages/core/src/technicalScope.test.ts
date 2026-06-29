import { describe, expect, it } from 'vitest';
import {
  parseTechnicalScope,
  TECHNICAL_SCOPE_SCHEMA_VERSION,
  validateTechnicalScopeAcceptanceRefs,
} from './technicalScope.js';
import { ValidationError } from './errors.js';

describe('parseTechnicalScope', () => {
  it('parses the versioned technical scope contract', () => {
    const scope = parseTechnicalScope(JSON.stringify(validScope()));

    expect(scope.schemaVersion).toBe(TECHNICAL_SCOPE_SCHEMA_VERSION);
    expect(scope.affectedRepos[0]).toEqual({
      repo: 'api',
      reason: 'Endpoint and validation changes',
      confidence: 'high',
    });
    expect(scope.components[0]?.pathGlob).toBe('packages/api/**');
  });

  it('rejects malformed scope with a useful field path', () => {
    expect(() => parseTechnicalScope({
      ...validScope(),
      affectedRepos: [{ repo: 'api', reason: 'API', confidence: 'certain' }],
    })).toThrow(ValidationError);

    try {
      parseTechnicalScope({ ...validScope(), components: [{ repo: 'web', pathGlob: 'src/**', type: 'frontend' }] });
      throw new Error('Expected parseTechnicalScope to throw');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(ValidationError);
      expect((error as ValidationError).errors[0]).toContain('components[0].repo');
    }
  });

  it('requires verification coverage for every affected repo', () => {
    expect(() => parseTechnicalScope({
      ...validScope(),
      affectedRepos: [
        { repo: 'api', reason: 'API', confidence: 'high' },
        { repo: 'web', reason: 'UI', confidence: 'medium' },
      ],
      components: [
        { repo: 'api', pathGlob: 'packages/api/**', type: 'backend' },
        { repo: 'web', pathGlob: 'apps/web/**', type: 'frontend' },
      ],
      verificationPlan: [{ acceptanceId: 'tests-pass', repo: 'api', command: 'pnpm test' }],
    })).toThrow(/web/);
  });

  it('validates verification plan references against acceptance ids', () => {
    const scope = parseTechnicalScope(validScope());

    expect(() => validateTechnicalScopeAcceptanceRefs(scope, ['tests-pass'])).not.toThrow();
    expect(() => validateTechnicalScopeAcceptanceRefs(scope, ['other-id'])).toThrow(ValidationError);
  });
});

function validScope() {
  return {
    schemaVersion: TECHNICAL_SCOPE_SCHEMA_VERSION,
    affectedRepos: [
      { repo: 'api', reason: 'Endpoint and validation changes', confidence: 'high' },
    ],
    components: [
      { repo: 'api', pathGlob: 'packages/api/**', type: 'backend' },
    ],
    owners: ['platform'],
    reviewers: ['tech-lead'],
    risks: ['Migration drift'],
    noGoZones: ['packages/api/legacy/**'],
    verificationPlan: [
      { acceptanceId: 'tests-pass', repo: 'api', command: 'pnpm test' },
    ],
    implementationNotes: 'Keep changes inside packages/api.',
  };
}
