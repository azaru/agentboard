import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import type { AuthInfo } from '../auth.js';

const listRunItemsMock = vi.fn();
const getProjectMock = vi.fn();
const finishRunWorkItemMock = vi.fn();

vi.mock('@agentboard/core', async () => {
  const actual = await vi.importActual<typeof import('@agentboard/core')>('@agentboard/core');
  return {
    ...actual,
    listRunItems: listRunItemsMock,
    getProject: getProjectMock,
    finishRunWorkItem: finishRunWorkItemMock,
  };
});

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
  });

  it('routes GET /v1/runs/pending through the pending list handler instead of run access', async () => {
    listRunItemsMock.mockResolvedValue([{ id: 'run-1', status: 'pending' }]);
    const requireRunAccess = vi.fn();
    const app = buildRunsTestServer(workerAuth, requireRunAccess);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/runs/pending',
    });

    expect(res.statusCode, res.body).toBe(200);
    expect(JSON.parse(res.body)).toEqual([{ id: 'run-1', status: 'pending' }]);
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

  it('accepts finish verification with checks but no command output fields', async () => {
    finishRunWorkItemMock.mockResolvedValue({
      result: { id: 'run-1', output: { verification: { passed: true } } },
      publishJobs: [],
      commentMirrorJobs: [],
      prOpenJobs: [],
    });
    const requireRunAccess = vi.fn().mockResolvedValue({
      taskKey: 'SOFT-1',
      projectId: 'project-1',
      capability: 'implement',
    });
    const app = buildRunsTestServer(workerAuth, requireRunAccess);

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
    }));
    await app.close();
  });
});

function buildRunsTestServer(identity: AuthInfo, requireRunAccess = vi.fn()) {
  const app = Fastify({ logger: false });
  registerRunRoutes(app, {
    pool: { query: vi.fn() } as unknown as Pool,
    auth: () => async () => undefined,
    getAuth: () => identity,
    requireRunAccess,
    commentAdapters: [],
    processCommentMirrorJobRefs: async () => undefined,
    processDueWorkItemTransitionJobs: async () => undefined,
    processPublishJobRefs: async () => undefined,
    processPrOpenJobRefs: async () => undefined,
  });
  return app;
}
