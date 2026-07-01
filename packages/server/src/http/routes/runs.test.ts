import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import type {
  CommentMirrorPlanner,
  Run,
  Task,
} from '@agentboard/core';
import type { AuthInfo } from '../auth.js';

const listRunItemsMock = vi.fn();
const getProjectMock = vi.fn();
const finishRunWorkItemMock = vi.fn();
const getRunWorkItemMock = vi.fn();
const startRunWorkMock = vi.fn();
const adaptersWithCapabilityMock = vi.fn();

vi.mock('@agentboard/core', async () => {
  const actual = await vi.importActual<typeof import('@agentboard/core')>('@agentboard/core');
  return {
    ...actual,
    listRunItems: listRunItemsMock,
    getProject: getProjectMock,
    finishRunWorkItem: finishRunWorkItemMock,
    getRunWorkItem: getRunWorkItemMock,
    startRunWork: startRunWorkMock,
  };
});

vi.mock('../../adapters/registry.js', () => ({
  adaptersWithCapability: adaptersWithCapabilityMock,
}));

const { registerRunRoutes } = await import('./runs.js');

const workerAuth: AuthInfo = {
  id: 'worker-1',
  name: 'worker',
  role: 'worker',
  organizationId: null,
  projectId: null,
  capabilities: ['clarify'],
};

describe('run routes', () => {
  beforeEach(() => {
    listRunItemsMock.mockReset();
    getProjectMock.mockReset();
    finishRunWorkItemMock.mockReset();
    getRunWorkItemMock.mockReset();
    startRunWorkMock.mockReset();
    adaptersWithCapabilityMock.mockReset();
    adaptersWithCapabilityMock.mockReturnValue([]);
  });

  it('routes pending run queries through the list handler instead of run access', async () => {
    listRunItemsMock.mockResolvedValue([runFixture({
      id: 'run-1',
      status: 'pending',
      worker: null,
      startedAt: null,
    })]);
    const requireRunAccess = vi.fn();
    const app = buildRunsTestServer(workerAuth, requireRunAccess);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/runs?status=pending',
    });

    expect(res.statusCode, res.body).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject([{
      id: 'run-1',
      status: 'pending',
      createdAt: '2026-06-30T09:30:00.000Z',
    }]);
    expect(listRunItemsMock).toHaveBeenCalledWith(expect.anything(), {
      status: 'pending',
      workflow: undefined,
      taskKey: undefined,
      projectId: null,
      capabilities: ['clarify'],
    });
    expect(requireRunAccess).not.toHaveBeenCalled();
    await app.close();
  });

  it('rejects invalid run list statuses before hitting core', async () => {
    const app = buildRunsTestServer(workerAuth);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/runs?status=queued',
    });

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error.code).toBe('bad_request');
    expect(listRunItemsMock).not.toHaveBeenCalled();
    await app.close();
  });

  it('starts runs with the canonical worker body', async () => {
    startRunWorkMock.mockResolvedValue(runFixture({
      id: 'run-1',
      status: 'running',
      worker: 'runner-1',
      startedAt: new Date('2026-06-30T09:31:00.000Z'),
    }));
    const requireRunAccess = vi.fn().mockResolvedValue({
      taskKey: 'SOFT-1',
      projectId: 'project-1',
      capability: 'implement',
    });
    const app = buildRunsTestServer(workerAuth, requireRunAccess);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/runs/run-1/start',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ worker: 'runner-1' }),
    });

    expect(res.statusCode, res.body).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({
      id: 'run-1',
      status: 'running',
      startedAt: '2026-06-30T09:31:00.000Z',
    });
    expect(requireRunAccess).toHaveBeenCalledWith(workerAuth, 'run-1', expect.anything());
    expect(startRunWorkMock).toHaveBeenCalledWith(expect.anything(), {
      runId: 'run-1',
      worker: 'runner-1',
    });
    await app.close();
  });

  it('passes context source providers to work item loading', async () => {
    const gather = vi.fn(async () => []);
    const supports = vi.fn(() => true);
    adaptersWithCapabilityMock.mockReturnValue([{
      provider: 'agentboard-context',
      supportsProjectIntegration: false,
      capabilities: {
        contextSources: {
          sourceKeys: ['project.docs'],
          supports,
          gather,
        },
      },
    }]);
    getRunWorkItemMock.mockResolvedValue({
      run: runFixture({ id: 'run-1', status: 'pending' }),
      task: taskFixture(),
      workflowConfig: {},
      agentProfileSnapshot: {},
      contextDocs: [],
      contextEvidence: [],
      documentation: [],
      comments: [],
      conversation: [],
      previousRuns: [],
    });
    const requireRunAccess = vi.fn().mockResolvedValue({
      taskKey: 'SOFT-1',
      projectId: 'project-1',
      capability: 'clarify',
    });
    const app = buildRunsTestServer(workerAuth, requireRunAccess);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/runs/run-1/work-item',
    });

    expect(res.statusCode, res.body).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({
      run: { id: 'run-1', createdAt: '2026-06-30T09:30:00.000Z' },
      task: { id: 'task-1', createdAt: '2026-06-29T10:00:00.000Z' },
    });
    expect(adaptersWithCapabilityMock).toHaveBeenCalledWith('contextSources');
    expect(getRunWorkItemMock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      runId: 'run-1',
      taskKey: 'SOFT-1',
      projectId: 'project-1',
      contextProviders: [{
        provider: 'agentboard-context',
        supportsProjectIntegration: false,
        sourceKeys: ['project.docs'],
        supports,
        gather,
      }],
    }));
    expect(getRunWorkItemMock.mock.calls[0]?.[1]).not.toHaveProperty('contextAdapters');
    await app.close();
  });

  it('accepts finish verification with checks but no command output fields', async () => {
    const planPullRequest = vi.fn();
    const canMirror = vi.fn(() => true);
    adaptersWithCapabilityMock.mockReturnValue([{
      provider: 'github_prs',
      capabilities: {
        comments: { canMirror },
        pullRequests: { planPullRequest },
      },
    }]);
    finishRunWorkItemMock.mockResolvedValue({
      result: runFixture({
        id: 'run-1',
        status: 'succeeded',
        worker: 'worker',
        output: { verification: { passed: true } },
        finishedAt: new Date('2026-06-30T09:40:00.000Z'),
      }),
    });
    const requireRunAccess = vi.fn().mockResolvedValue({
      taskKey: 'SOFT-1',
      projectId: 'project-1',
      capability: 'implement',
    });
    const app = buildRunsTestServer(workerAuth, requireRunAccess, [{
      provider: 'github_prs',
      canMirror,
    }]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/runs/run-1/finish',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        worker: 'worker',
        status: 'succeeded',
        head: {
          branch: 'agentboard/SOFT-1-run',
          sha: 'abc123',
          remoteUrl: 'https://github.com/acme/api.git',
          baseBranch: 'develop',
        },
        verification: {
          passed: true,
          checks: [{
            id: 'manual-review',
            name: 'manual review',
            passed: true,
            status: 'skipped',
            type: 'manual',
            details: 'manual verification recorded by acceptance criteria',
          }],
        },
      }),
    });

    expect(res.statusCode, res.body).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({
      id: 'run-1',
      status: 'succeeded',
      finishedAt: '2026-06-30T09:40:00.000Z',
    });
    expect(finishRunWorkItemMock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      runId: 'run-1',
      taskKey: 'SOFT-1',
      projectId: 'project-1',
      head: {
        branch: 'agentboard/SOFT-1-run',
        sha: 'abc123',
        remoteUrl: 'https://github.com/acme/api.git',
        baseBranch: 'develop',
      },
      verification: expect.objectContaining({
        passed: true,
        trust: 'self_reported',
        checks: [expect.objectContaining({ id: 'manual-review', passed: true })],
      }),
      prPlanners: [{
        provider: 'github_prs',
        plan: planPullRequest,
      }],
      commentPlanners: [{
        provider: 'github_prs',
        canMirror,
      }],
    }));
    expect(finishRunWorkItemMock.mock.calls[0]?.[1]).not.toHaveProperty('prAdapters');
    expect(finishRunWorkItemMock.mock.calls[0]?.[1]).not.toHaveProperty('commentAdapters');
    await app.close();
  });
});

function buildRunsTestServer(
  identity: AuthInfo,
  requireRunAccess = vi.fn(),
  commentPlanners: CommentMirrorPlanner[] = [],
) {
  const app = Fastify({ logger: false });
  registerRunRoutes(app, {
    pool: { query: vi.fn() } as unknown as Pool,
    auth: () => async () => undefined,
    getAuth: () => identity,
    requireRunAccess,
    commentPlanners,
  });
  return app;
}

function taskFixture(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task-1',
    projectId: 'project-1',
    key: 'SOFT-1',
    title: 'Task',
    description: '',
    state: 'ready',
    metadata: {},
    externalProvider: null,
    externalId: null,
    externalDeletedAt: null,
    claimedBy: null,
    leaseExpiresAt: null,
    createdAt: new Date('2026-06-29T10:00:00.000Z'),
    updatedAt: new Date('2026-06-29T10:00:00.000Z'),
    ...overrides,
  };
}

function runFixture(overrides: Partial<Run> = {}): Run {
  return {
    id: 'run-1',
    taskId: 'task-1',
    task: { key: 'SOFT-1', projectId: 'project-1' },
    workflow: 'implement',
    dedupKey: null,
    status: 'running',
    worker: 'worker-1',
    workflowConfig: { repo: 'api' },
    agentProfileId: null,
    agentProfileSnapshot: { key: 'implementer' },
    output: {},
    error: null,
    startedAt: new Date('2026-06-30T09:31:00.000Z'),
    finishedAt: null,
    createdAt: new Date('2026-06-30T09:30:00.000Z'),
    ...overrides,
  };
}
