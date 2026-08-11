import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import type { Project as CoreProject, ProjectIntegration as CoreProjectIntegration } from '@agentboard/core';
import type { AuthInfo } from '../auth.js';

const getProjectMock = vi.fn();
const listProjectIntegrationSettingsMock = vi.fn();
const createProjectIntegrationSettingsMock = vi.fn();
const updateProjectIntegrationSettingsMock = vi.fn();

vi.mock('@agentboard/core', async () => {
  const actual = await vi.importActual<typeof import('@agentboard/core')>('@agentboard/core');
  return {
    ...actual,
    getProject: getProjectMock,
    listProjectIntegrationSettings: listProjectIntegrationSettingsMock,
    createProjectIntegrationSettings: createProjectIntegrationSettingsMock,
    updateProjectIntegrationSettings: updateProjectIntegrationSettingsMock,
  };
});

const { registerProjectIntegrationRoutes } = await import('./projectIntegrations.js');

const adminAuth: AuthInfo = {
  id: 'admin-1',
  name: 'admin',
  role: 'admin',
  organizationId: null,
  projectId: null,
  capabilities: [],
};

const scopedWorkerAuth: AuthInfo = {
  id: 'worker-1',
  name: 'worker',
  role: 'worker',
  organizationId: 'org-1',
  projectId: 'project-1',
  capabilities: [],
};

describe('project integration routes', () => {
  beforeEach(() => {
    getProjectMock.mockReset();
    listProjectIntegrationSettingsMock.mockReset();
    createProjectIntegrationSettingsMock.mockReset();
    updateProjectIntegrationSettingsMock.mockReset();
  });

  it('lists integrations by canonical project UUID after resolving a slug', async () => {
    getProjectMock.mockResolvedValue(project());
    listProjectIntegrationSettingsMock.mockResolvedValue([integration()]);
    const app = buildIntegrationTestServer(scopedWorkerAuth);

    const res = await app.inject({ method: 'GET', url: '/v1/projects/api-project/integrations' });

    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual([integrationDto()]);
    expect(listProjectIntegrationSettingsMock).toHaveBeenCalledWith(expect.anything(), { projectId: 'project-1' });
    await app.close();
  });

  it('creates and updates integrations only within the authorized project', async () => {
    getProjectMock.mockResolvedValue(project());
    createProjectIntegrationSettingsMock.mockResolvedValue(integration({ id: 'integration-2' }));
    updateProjectIntegrationSettingsMock.mockResolvedValue(integration({ enabled: false }));
    const app = buildIntegrationTestServer(scopedWorkerAuth);

    const created = await app.inject({
      method: 'POST',
      url: '/v1/projects/api-project/integrations',
      payload: { provider: 'jira', config: { projectKey: 'OPS' }, credentials: { apiToken: 'secret' } },
    });
    const updated = await app.inject({
      method: 'PATCH',
      url: '/v1/projects/api-project/integrations/integration-1',
      payload: { enabled: false },
    });

    expect(created.statusCode).toBe(201);
    expect(updated.statusCode).toBe(200);
    expect(createProjectIntegrationSettingsMock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ projectId: 'project-1' }));
    expect(updateProjectIntegrationSettingsMock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ projectId: 'project-1' }));
    await app.close();
  });

  it('rejects a scoped worker accessing another project', async () => {
    getProjectMock.mockResolvedValue(project({ id: 'project-2', slug: 'other-project' }));
    const app = buildIntegrationTestServer(scopedWorkerAuth);

    const res = await app.inject({ method: 'GET', url: '/v1/projects/other-project/integrations' });

    expect(res.statusCode).toBe(403);
    expect(listProjectIntegrationSettingsMock).not.toHaveBeenCalled();
    await app.close();
  });

  it('rejects project-scoped integration access without a project scope', async () => {
    const app = buildIntegrationTestServer({ ...scopedWorkerAuth, projectId: null });

    const res = await app.inject({ method: 'GET', url: '/v1/projects/project-1/integrations' });

    expect(res.statusCode).toBe(403);
    expect(getProjectMock).not.toHaveBeenCalled();
    await app.close();
  });

  it('does not mount discovery or catalog routes', async () => {
    const app = buildIntegrationTestServer();

    const discover = await app.inject({ method: 'POST', url: '/v1/projects/project-1/integrations/discover', payload: {} });
    const catalog = await app.inject({ method: 'POST', url: '/v1/projects/project-1/integrations/catalog', payload: {} });

    expect(discover.statusCode).toBe(404);
    expect(catalog.statusCode).toBe(404);
    await app.close();
  });
});

function buildIntegrationTestServer(identity: AuthInfo = adminAuth) {
  const app = Fastify({ logger: false });
  registerProjectIntegrationRoutes(app, {
    pool: {} as Pool,
    auth: () => async () => {},
    getAuth: () => identity,
    requireProjectAccess: (auth, projectId, reply) => {
      if (auth.role === 'admin' || auth.projectId === projectId) return true;
      reply.code(403).send({ error: { code: 'forbidden', message: 'Token is not scoped to this project' } });
      return false;
    },
  });
  return app;
}

function project(overrides: Partial<CoreProject> = {}): CoreProject {
  return {
    id: 'project-1',
    organizationId: 'org-1',
    slug: 'api-project',
    name: 'API Project',
    templateKey: 'software-team',
    config: { name: 'API Project', initialState: 'backlog', doneState: 'done', states: {} },
    configYaml: 'states: {}',
    createdAt: new Date('2026-06-30T08:00:00.000Z'),
    updatedAt: new Date('2026-06-30T08:15:00.000Z'),
    ...overrides,
  };
}

function integration(overrides: Partial<CoreProjectIntegration> = {}): CoreProjectIntegration {
  return {
    id: 'integration-1',
    projectId: 'project-1',
    provider: 'jira',
    name: 'Jira',
    config: { projectKey: 'OPS' },
    credentialsRef: 'secret://jira',
    hasCredentials: true,
    enabled: true,
    createdAt: new Date('2026-06-30T08:00:00.000Z'),
    updatedAt: new Date('2026-06-30T08:15:00.000Z'),
    ...overrides,
  };
}

function integrationDto() {
  return {
    id: 'integration-1',
    projectId: 'project-1',
    provider: 'jira',
    name: 'Jira',
    config: { projectKey: 'OPS' },
    credentialsRef: 'secret://jira',
    hasCredentials: true,
    enabled: true,
    createdAt: '2026-06-30T08:00:00.000Z',
    updatedAt: '2026-06-30T08:15:00.000Z',
  };
}
