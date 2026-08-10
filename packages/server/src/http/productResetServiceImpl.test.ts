import { describe, expect, it } from 'vitest';
import { ProductResetHttpError } from './productResetService.js';
import { selectGitHubIntegration } from './productResetServiceImpl.js';

const locator = { provider: 'github' as const, owner: 'Acme', name: 'Payments' };

describe('product-reset GitHub integration selection', () => {
  it('matches configured repositories case-insensitively for owner/name locators', () => {
    const selected = selectGitHubIntegration([
      { id: 'github-other', projectId: 'project-1', config: { repository: 'acme/other' } },
      { id: 'github-payments', projectId: 'project-1', config: { repository: 'acme/payments' } },
    ], locator);

    expect(selected.id).toBe('github-payments');
  });

  it('rejects ambiguous integrations when no configured repository identifies one', () => {
    expect(() => selectGitHubIntegration([
      { id: 'github-a', projectId: 'project-1', config: {} },
      { id: 'github-b', projectId: 'project-1', config: {} },
    ], locator)).toThrowError(new ProductResetHttpError(
      'conflict',
      'Multiple enabled GitHub integrations match this repository',
    ));
  });

  it('accepts a fullName-only locator and does not use provider-derived fields from the request', () => {
    const selected = selectGitHubIntegration([
      { id: 'github-payments', projectId: 'project-1', config: { repository: 'ACME/PAYMENTS', defaultBranch: 'release' } },
    ], { provider: 'github', fullName: 'acme/payments' });

    expect(selected.id).toBe('github-payments');
  });
});
