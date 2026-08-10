import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { JiraProviderError } from '@agentboard/adapter-jira';
import {
  processDueProductResetOutboxJobs,
  type ProductResetOutboxDependencies,
} from './productResetOutbox.js';
import type { ClaimOutboxJobsInput, Db, OutboxJob } from '@agentboard/core/infra';

const pool = {} as Pool;
const identity = {
  provider: 'jira' as const,
  siteUrl: 'https://acme.atlassian.net',
  projectKey: 'APP',
  issueKey: 'APP-1',
  issueId: '10001',
};
const revision = { revision: '17', hash: 'sha256:old' };
const snapshot = {
  identity,
  revision: { revision: '18', hash: 'sha256:new' },
  fields: {
    summary: 'Updated',
    description: null,
    labels: [],
    customFields: {},
  },
};

function job(kind: OutboxJob['kind'], overrides: Partial<OutboxJob> = {}): OutboxJob {
  const now = new Date('2026-08-10T10:00:00.000Z');
  return {
    id: kind === 'jira_issue_update' ? 'publish-1' : 'link-1',
    projectId: 'project-1',
    integrationId: 'integration-1',
    collaborativeEditSessionId: 'session-1',
    executionSessionId: null,
    kind,
    payload: kind === 'jira_issue_update'
      ? { jiraIssue: identity, patch: { summary: 'Updated' } }
      : { jiraIssue: identity, workspaceUrl: 'https://agentboard.example/projects/project-1/sessions/session-1' },
    result: null,
    resultJiraRevision: null,
    resultJiraHash: null,
    idempotencyKey: `${kind}:1`,
    jiraBaseRevision: kind === 'jira_issue_update' ? revision.revision : null,
    jiraBaseHash: kind === 'jira_issue_update' ? revision.hash : null,
    status: 'running',
    attempts: 1,
    maxAttempts: 10,
    availableAt: now,
    leaseOwner: 'worker-1',
    leaseExpiresAt: new Date('2026-08-10T10:05:00.000Z'),
    fenceToken: 'fence-1',
    lastError: null,
    deadLetteredAt: null,
    completedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function dependencies(
  claimed: OutboxJob,
  overrides: Partial<ProductResetOutboxDependencies> = {},
): ProductResetOutboxDependencies {
  const claim = vi.fn(async (_db: Db, input: ClaimOutboxJobsInput) =>
    input.kind === claimed.kind ? [claimed] : []
  );
  return {
    workerId: 'worker-1',
    now: () => new Date('2026-08-10T10:00:00.000Z'),
    claimOutboxJobs: claim as ProductResetOutboxDependencies['claimOutboxJobs'],
    listEnabledProjectIntegrationsByProvider: vi.fn(async () => [{
      id: 'integration-1',
      projectId: 'project-1',
      provider: 'jira',
      name: 'Jira',
      config: {},
      credentialsRef: null,
      hasCredentials: true,
      enabled: true,
      createdAt: new Date(),
      updatedAt: new Date(),
      project: { id: 'project-1', slug: 'app', name: 'App', organizationId: 'org-1', config: {} as never },
    }]),
    getProjectIntegrationCredentials: vi.fn(async () => ({
      baseUrl: 'https://acme.atlassian.net',
      email: 'agent@example.com',
      apiToken: 'secret-is-only-in-memory',
    })),
    upsertJiraWorkspaceLink: vi.fn(async () => ({ globalId: 'agentboard:workspace:1', workspaceUrl: 'https://agentboard.example' })),
    applyJiraIssuePatch: vi.fn(async () => ({ outcome: 'applied' as const, snapshot })),
    markOutboxJobSucceeded: vi.fn(async () => claimed) as ProductResetOutboxDependencies['markOutboxJobSucceeded'],
    markOutboxJobFailed: vi.fn(async () => ({ ...claimed, status: 'failed' as const })) as ProductResetOutboxDependencies['markOutboxJobFailed'],
    completePublish: vi.fn(async () => {}),
    failPublish: vi.fn(async () => {}),
    ...overrides,
  };
}

describe('product-reset outbox worker', () => {
  it('upserts a workspace link and acknowledges it without a Jira comment', async () => {
    const link = job('jira_workspace_link');
    const deps = dependencies(link);
    await processDueProductResetOutboxJobs(pool, deps);

    expect(deps.upsertJiraWorkspaceLink).toHaveBeenCalledWith(expect.objectContaining({
      identity,
      sessionId: 'session-1',
      workspaceUrl: expect.stringContaining('https://agentboard.example'),
    }));
    expect(deps.markOutboxJobSucceeded).toHaveBeenCalledTimes(1);
    expect(deps.failPublish).not.toHaveBeenCalled();
  });

  it('completes the session with the returned revision before acknowledging the update', async () => {
    const update = job('jira_issue_update');
    const order: string[] = [];
    const deps = dependencies(update, {
      applyJiraIssuePatch: vi.fn(async () => {
        order.push('jira');
        return { outcome: 'applied' as const, snapshot };
      }),
      completePublish: vi.fn(async (input) => {
        order.push(`complete:${input.publishedRevision.revision}`);
      }),
      markOutboxJobSucceeded: vi.fn(async () => {
        order.push('outbox');
        return update;
      }) as ProductResetOutboxDependencies['markOutboxJobSucceeded'],
    });
    await processDueProductResetOutboxJobs(pool, deps);

    expect(order).toEqual(['jira', 'complete:18', 'outbox']);
    expect(deps.markOutboxJobSucceeded).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      resultJiraRevision: '18',
      resultJiraHash: 'sha256:new',
    }));
  });

  it('recovers an already-applied Jira update through the same completion path', async () => {
    const update = job('jira_issue_update');
    const deps = dependencies(update, {
      applyJiraIssuePatch: vi.fn(async () => ({ outcome: 'already_applied' as const, snapshot })),
    });
    await processDueProductResetOutboxJobs(pool, deps);

    expect(deps.completePublish).toHaveBeenCalledWith(expect.objectContaining({
      publishedRevision: snapshot.revision,
    }));
    expect(deps.markOutboxJobSucceeded).toHaveBeenCalledTimes(1);
  });

  it('surfaces a stale success fence after completion without failing the session', async () => {
    const update = job('jira_issue_update');
    const completePublish = vi.fn(async () => {});
    const markSucceeded = vi.fn(async () => null) as ProductResetOutboxDependencies['markOutboxJobSucceeded'];
    const deps = dependencies(update, { completePublish, markOutboxJobSucceeded: markSucceeded });

    await expect(processDueProductResetOutboxJobs(pool, deps))
      .rejects.toThrow("lost its lease fence before acknowledgement");
    expect(completePublish).toHaveBeenCalledWith(expect.objectContaining({
      publishedRevision: snapshot.revision,
    }));
    expect(deps.markOutboxJobFailed).not.toHaveBeenCalled();
    expect(deps.failPublish).not.toHaveBeenCalled();
  });

  it('retries provider outages without failing the session before dead-letter', async () => {
    const update = job('jira_issue_update');
    const markFailed = vi.fn(async () => ({ ...update, status: 'failed' as const }));
    const deps = dependencies(update, {
      applyJiraIssuePatch: vi.fn(async () => {
        throw new JiraProviderError('update', 503);
      }),
      markOutboxJobFailed: markFailed as ProductResetOutboxDependencies['markOutboxJobFailed'],
    });
    await processDueProductResetOutboxJobs(pool, deps);

    expect(markFailed).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ retryable: true }));
    expect(deps.failPublish).not.toHaveBeenCalled();
  });

  it('dead-letters non-retryable provider conflicts and preserves the failed publication', async () => {
    const update = job('jira_issue_update');
    const markFailed = vi.fn(async () => ({ ...update, status: 'dead_letter' as const }));
    const deps = dependencies(update, {
      applyJiraIssuePatch: vi.fn(async () => {
        throw new JiraProviderError('update', 409);
      }),
      markOutboxJobFailed: markFailed as ProductResetOutboxDependencies['markOutboxJobFailed'],
    });
    await processDueProductResetOutboxJobs(pool, deps);

    expect(markFailed).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ retryable: false }));
    expect(deps.failPublish).toHaveBeenCalledWith(expect.objectContaining({
      projectId: 'project-1',
      sessionId: 'session-1',
      publicationJobId: 'publish-1',
    }));
  });

  it('does not mutate the session when a stale outbox fence rejects failure acknowledgement', async () => {
    const update = job('jira_issue_update');
    const deps = dependencies(update, {
      applyJiraIssuePatch: vi.fn(async () => {
        throw new JiraProviderError('update', 503);
      }),
      markOutboxJobFailed: vi.fn(async () => null) as ProductResetOutboxDependencies['markOutboxJobFailed'],
    });
    await expect(processDueProductResetOutboxJobs(pool, deps))
      .rejects.toThrow("lost its lease fence before acknowledgement");

    expect(deps.failPublish).not.toHaveBeenCalled();
  });
});
