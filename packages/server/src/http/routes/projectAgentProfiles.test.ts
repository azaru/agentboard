import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import type { AgentProfile as CoreAgentProfile } from '@agentboard/core';
import type { AuthInfo } from '../auth.js';

const getProjectMock = vi.fn();
const listAgentProfilesMock = vi.fn();
const createAgentProfileMock = vi.fn();
const updateAgentProfileMock = vi.fn();

vi.mock('@agentboard/core', async () => {
  const actual = await vi.importActual<typeof import('@agentboard/core')>('@agentboard/core');
  return {
    ...actual,
    createAgentProfile: createAgentProfileMock,
    getProject: getProjectMock,
    listAgentProfiles: listAgentProfilesMock,
    updateAgentProfile: updateAgentProfileMock,
  };
});

const { registerProjectAgentProfileRoutes } = await import('./projectAgentProfiles.js');

const adminAuth: AuthInfo = {
  id: 'admin-1',
  name: 'admin',
  role: 'admin',
  organizationId: null,
  projectId: null,
  capabilities: [],
};

describe('project agent profile routes', () => {
  beforeEach(() => {
    getProjectMock.mockReset();
    listAgentProfilesMock.mockReset();
    createAgentProfileMock.mockReset();
    updateAgentProfileMock.mockReset();
  });

  it('lists project-scoped agent profiles as canonical DTOs', async () => {
    getProjectMock.mockResolvedValue({ id: 'project-1' });
    listAgentProfilesMock.mockResolvedValue([agentProfile()]);
    const app = buildAgentProfileTestServer();

    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects/api-project/agent-profiles',
    });

    expect(res.statusCode, res.body).toBe(200);
    expect(JSON.parse(res.body)).toEqual([agentProfileDto()]);
    expect(getProjectMock).toHaveBeenCalledWith(expect.anything(), 'api-project');
    expect(listAgentProfilesMock).toHaveBeenCalledWith(expect.anything(), 'api-project');
    await app.close();
  });

  it('creates an agent profile through the canonical request body', async () => {
    createAgentProfileMock.mockResolvedValue(agentProfile({
      id: 'profile-2',
      key: 'reviewer',
      name: 'Reviewer',
      capability: 'review',
      capabilities: ['review'],
      executorKey: 'codex-cli',
    }));
    const app = buildAgentProfileTestServer();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/projects/api-project/agent-profiles',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        key: 'reviewer',
        name: 'Reviewer',
        capability: 'review',
        capabilities: ['review'],
        executorKey: 'codex-cli',
        executorConfig: { command: 'codex' },
        promptTemplate: 'Review the task.',
        modelConfig: { contextBudgetTokens: 32000 },
        enabled: true,
      }),
    });

    expect(res.statusCode, res.body).toBe(201);
    expect(JSON.parse(res.body)).toMatchObject({
      id: 'profile-2',
      key: 'reviewer',
      capability: 'review',
      capabilities: ['review'],
      executorKey: 'codex-cli',
    });
    expect(createAgentProfileMock).toHaveBeenCalledWith(expect.anything(), 'api-project', {
      key: 'reviewer',
      name: 'Reviewer',
      capability: 'review',
      capabilities: ['review'],
      executorKey: 'codex-cli',
      executorConfig: { command: 'codex' },
      promptTemplate: 'Review the task.',
      modelConfig: { contextBudgetTokens: 32000 },
      enabled: true,
    });
    await app.close();
  });

  it('updates an agent profile through the canonical patch body', async () => {
    updateAgentProfileMock.mockResolvedValue(agentProfile({
      enabled: false,
      modelConfig: { contextBudgetTokens: 64000 },
    }));
    const app = buildAgentProfileTestServer();

    const res = await app.inject({
      method: 'PATCH',
      url: '/v1/projects/api-project/agent-profiles/profile-1',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        enabled: false,
        modelConfig: { contextBudgetTokens: 64000 },
      }),
    });

    expect(res.statusCode, res.body).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({
      id: 'profile-1',
      enabled: false,
      modelConfig: { contextBudgetTokens: 64000 },
    });
    expect(updateAgentProfileMock).toHaveBeenCalledWith(expect.anything(), 'api-project', 'profile-1', {
      enabled: false,
      modelConfig: { contextBudgetTokens: 64000 },
    });
    await app.close();
  });

  it('rejects invalid agent profile create bodies before calling core', async () => {
    const app = buildAgentProfileTestServer();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/projects/api-project/agent-profiles',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        key: 'reviewer',
        name: 'Reviewer',
        capability: 'unknown',
      }),
    });

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error.code).toBe('bad_request');
    expect(createAgentProfileMock).not.toHaveBeenCalled();
    await app.close();
  });
});

function buildAgentProfileTestServer(identity: AuthInfo = adminAuth) {
  const app = Fastify({ logger: false });
  registerProjectAgentProfileRoutes(app, {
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

function agentProfile(overrides: Partial<CoreAgentProfile> = {}): CoreAgentProfile {
  return {
    ...agentProfileBase(),
    ...overrides,
  };
}

function agentProfileBase(): CoreAgentProfile {
  return {
    id: 'profile-1',
    projectId: 'project-1',
    key: 'implementer',
    name: 'Implementer',
    capability: 'implement',
    capabilities: ['implement', 'test'],
    executorKey: 'polling-worker',
    executorConfig: { queue: 'default' },
    promptTemplate: 'Implement the task.',
    modelConfig: { contextBudgetTokens: 120000 },
    enabled: true,
    createdAt: new Date('2026-06-30T08:00:00.000Z'),
    updatedAt: new Date('2026-06-30T08:15:00.000Z'),
  };
}

function agentProfileDto() {
  return {
    id: 'profile-1',
    projectId: 'project-1',
    key: 'implementer',
    name: 'Implementer',
    capability: 'implement',
    capabilities: ['implement', 'test'],
    executorKey: 'polling-worker',
    executorConfig: { queue: 'default' },
    promptTemplate: 'Implement the task.',
    modelConfig: { contextBudgetTokens: 120000 },
    enabled: true,
    createdAt: '2026-06-30T08:00:00.000Z',
    updatedAt: '2026-06-30T08:15:00.000Z',
  };
}
