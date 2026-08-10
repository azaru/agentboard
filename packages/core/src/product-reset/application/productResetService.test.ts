import { describe, expect, it, vi } from 'vitest';
import {
  createProductResetApplicationService,
  ProductResetError,
  selectGitHubIntegration,
} from './productResetService.js';
import type { ProductResetPersistence } from './persistence.js';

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

  it('passes the human Jira locator through before persisting the canonical execution identity', async () => {
    const locator = {
      provider: 'jira' as const,
      siteUrl: 'https://acme.atlassian.net',
      projectKey: 'APP',
      issueKey: 'APP-1',
    };
    const snapshot = {
      identity: { ...locator, issueId: '1001' },
      revision: { revision: '17', hash: 'sha256:issue-17' },
      fields: { summary: 'Implement payments', description: null, labels: [], customFields: {} },
    };
    const readIssue = vi.fn().mockResolvedValue({ integrationId: 'jira-1', snapshot });
    const persistence = {
      assertProject: vi.fn().mockResolvedValue(true),
      createExecution: vi.fn().mockResolvedValue({ session: { id: 'execution-1' }, job: {} }),
      getExecution: vi.fn().mockResolvedValue({
        id: 'execution-1', project_id: 'project-1', jira_work_item_id: 'work-item-1', stage: 'implementation',
        status: 'queued', base_jira_revision: '17', base_jira_hash: 'sha256:issue-17',
        current_jira_revision: '17', current_jira_hash: 'sha256:issue-17',
        created_at: new Date('2026-08-10T10:00:00.000Z'), updated_at: new Date('2026-08-10T10:00:00.000Z'),
      }),
      getSessionIssue: vi.fn().mockResolvedValue({
        site_url: snapshot.identity.siteUrl, project_key: snapshot.identity.projectKey,
        external_key: snapshot.identity.issueKey, external_id: snapshot.identity.issueId, integration_id: 'jira-1',
      }),
      getOpenJobId: vi.fn().mockResolvedValue('job-1'),
    } as unknown as ProductResetPersistence;
    const service = createProductResetApplicationService({
      persistence,
      jira: { readIssue },
      context: {} as never,
      github: {} as never,
      workspaceUrls: { create: ({ projectId, sessionId }) => `https://agentboard.test/${projectId}/${sessionId}` },
    });

    const session = await service.createExecutionSession({
      projectId: 'project-1',
      actor: { id: 'admin-1', name: 'admin', role: 'admin' },
      input: { stage: 'implementation', jiraIssue: locator, idempotencyKey: 'execution-1' },
    });

    expect(readIssue).toHaveBeenCalledWith({ projectId: 'project-1', locator });
    expect(persistence.createExecution).toHaveBeenCalledWith(expect.objectContaining({
      snapshot,
      integrationId: 'jira-1',
    }));
    expect(session.jiraIssue).toEqual(snapshot.identity);
  });
});
