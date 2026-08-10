import { describe, expect, it } from 'vitest';
import {
  ProductResetError,
  selectGitHubIntegration,
} from './productResetService.js';

describe('product-reset application policies', () => {
  it('matches configured GitHub repositories case-insensitively', () => {
    const selected = selectGitHubIntegration([
      { id: 'other', projectId: 'project-1', config: { repository: 'acme/other' } },
      { id: 'payments', projectId: 'project-1', config: { repository: 'acme/payments' } },
    ], { provider: 'github', owner: 'Acme', name: 'Payments' });

    expect(selected.id).toBe('payments');
  });

  it('rejects ambiguous unconfigured integrations', () => {
    expect(() => selectGitHubIntegration([
      { id: 'a', projectId: 'project-1', config: {} },
      { id: 'b', projectId: 'project-1', config: {} },
    ], { provider: 'github', owner: 'acme', name: 'payments' })).toThrowError(
      new ProductResetError('conflict', 'Multiple enabled GitHub integrations match this repository'),
    );
  });

  it('accepts a fullName-only repository locator', () => {
    expect(selectGitHubIntegration([
      { id: 'payments', projectId: 'project-1', config: { repository: 'ACME/PAYMENTS' } },
    ], { provider: 'github', fullName: 'acme/payments' }).id).toBe('payments');
  });
});
