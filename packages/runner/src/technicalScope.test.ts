import { describe, expect, it } from 'vitest';
import {
  evaluateScopeGuard,
  findTechnicalScopeInDocs,
  parseTechnicalScope,
  resolveScopeGuardConfig,
} from './technicalScope.js';

describe('runner technical scope helpers', () => {
  it('parses schemaVersion 1 technical-scope.json and derives a single affected repo', () => {
    const scope = parseTechnicalScope(scopeJson());

    expect(scope).toMatchObject({
      repo: 'web',
      affectedRepos: [{ repo: 'web', reason: 'UI change', confidence: 'high' }],
      components: [{ repo: 'web', pathGlob: 'apps/web/**', type: 'frontend' }],
      noGoZones: ['apps/web/legacy/**'],
    });
  });

  it('finds technical-scope.json among context docs', () => {
    const scope = findTechnicalScopeInDocs([
      { name: 'tech-spec.md', content: '# Spec' },
      { name: 'technical-scope.json', content: JSON.stringify(scopeJson()) },
    ]);

    expect(scope?.repo).toBe('web');
  });

  it('evaluates scope guard violations for the selected repo', () => {
    const scope = parseTechnicalScope(scopeJson());
    const guard = resolveScopeGuardConfig({ scopeGuard: 'fail' });

    expect(evaluateScopeGuard(
      [{ path: 'apps/web/page.tsx' }, { path: 'apps/web/legacy/old.ts' }, { path: 'packages/api/index.ts' }],
      scope,
      guard,
      'web',
    )).toMatchObject({
      status: 'failed',
      violations: [
        { path: 'apps/web/legacy/old.ts', reason: 'no_go_zone' },
        { path: 'packages/api/index.ts', reason: 'outside_components' },
      ],
    });
  });
});

function scopeJson() {
  return {
    schemaVersion: 1,
    affectedRepos: [{ repo: 'web', reason: 'UI change', confidence: 'high' }],
    components: [{ repo: 'web', pathGlob: 'apps/web/**', type: 'frontend' }],
    owners: ['frontend'],
    reviewers: ['tech-lead'],
    risks: ['visual regression'],
    noGoZones: ['apps/web/legacy/**'],
    verificationPlan: [{ acceptanceId: 'ui-tests', repo: 'web', command: 'pnpm test' }],
    implementationNotes: 'Keep changes inside apps/web.',
  };
}
