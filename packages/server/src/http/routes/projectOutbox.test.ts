import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import type { AuthInfo } from '../auth.js';

const getProjectMock = vi.fn();
const listProjectOutboxIssuesMock = vi.fn();
const retryProjectOutboxIssueMock = vi.fn();

vi.mock('@agentboard/core', async () => {
  const actual = await vi.importActual<typeof import('@agentboard/core')>('@agentboard/core');
  return {
    ...actual,
    getProject: getProjectMock,
    listProjectOutboxIssues: listProjectOutboxIssuesMock,
    retryProjectOutboxIssue: retryProjectOutboxIssueMock,
  };
});

const { registerProjectOutboxRoutes } = await import('./projectOutbox.js');

const adminAuth: AuthInfo = {
  id: 'admin-1',
  name: 'admin',
  role: 'admin',
  organizationId: null,
  projectId: null,
  capabilities: [],
};

describe('project outbox routes', () => {
  beforeEach(() => {
    getProjectMock.mockReset();
    listProjectOutboxIssuesMock.mockReset();
    retryProjectOutboxIssueMock.mockReset();
  });

  it('returns canonical contract DTOs for dead-lettered jobs', async () => {
    getProjectMock.mockResolvedValue({ id: 'project-1' });
    listProjectOutboxIssuesMock.mockResolvedValue([outboxIssue()]);
    const app = buildOutboxTestServer();

    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects/project-one/outbox-issues?limit=10',
    });

    expect(res.statusCode, res.body).toBe(200);
    expect(JSON.parse(res.body)).toEqual([{
      id: 'job-1',
      kind: 'semantic_memory',
      projectId: 'project-1',
      provider: null,
      integrationId: null,
      taskId: null,
      attempts: 5,
      lastError: 'embedding boom',
      createdAt: '2026-06-30T08:00:00.000Z',
      updatedAt: '2026-06-30T08:15:00.000Z',
    }]);
    expect(listProjectOutboxIssuesMock).toHaveBeenCalledWith(expect.anything(), {
      projectId: 'project-1',
      limit: 10,
    });
    await app.close();
  });

  it('retries through the canonical retry body and returns a contract DTO', async () => {
    getProjectMock.mockResolvedValue({ id: 'project-1' });
    retryProjectOutboxIssueMock.mockResolvedValue({
      ...outboxIssue(),
      attempts: 0,
      lastError: null,
    });
    const app = buildOutboxTestServer();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/projects/project-one/outbox-issues/job-1/retry',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ kind: 'semantic_memory' }),
    });

    expect(res.statusCode, res.body).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({
      id: 'job-1',
      kind: 'semantic_memory',
      attempts: 0,
      lastError: null,
      updatedAt: '2026-06-30T08:15:00.000Z',
    });
    expect(retryProjectOutboxIssueMock).toHaveBeenCalledWith(expect.anything(), {
      projectId: 'project-1',
      kind: 'semantic_memory',
      jobId: 'job-1',
      actor: 'admin',
    });
    await app.close();
  });
});

function buildOutboxTestServer(identity: AuthInfo = adminAuth) {
  const app = Fastify({ logger: false });
  registerProjectOutboxRoutes(app, {
    pool: {} as Pool,
    auth: () => async () => {},
    getAuth: () => identity,
    requireProjectAccess: (auth, projectId, reply) => {
      if (auth.role === 'admin' && (auth.projectId === null || auth.projectId === projectId)) return true;
      reply.code(403).send({ error: { code: 'forbidden', message: 'Token is not scoped to this project' } });
      return false;
    },
  });
  return app;
}

function outboxIssue() {
  return {
    id: 'job-1',
    kind: 'semantic_memory',
    projectId: 'project-1',
    provider: null,
    integrationId: null,
    taskId: null,
    attempts: 5,
    lastError: 'embedding boom',
    createdAt: new Date('2026-06-30T08:00:00.000Z'),
    updatedAt: new Date('2026-06-30T08:15:00.000Z'),
  };
}
