import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import type { Project as CoreProject } from '@agentboard/core';
import type { AuthInfo } from '../auth.js';

const createProjectWithIntegrationsMock = vi.fn();
const listProjectsMock = vi.fn();
const getProjectMock = vi.fn();
const deleteProjectMock = vi.fn();

vi.mock('@agentboard/core', async () => {
  const actual = await vi.importActual<typeof import('@agentboard/core')>('@agentboard/core');
  return {
    ...actual,
    createProjectWithIntegrations: createProjectWithIntegrationsMock,
    deleteProject: deleteProjectMock,
    getProject: getProjectMock,
    listProjects: listProjectsMock,
  };
});

const { registerProjectRoutes } = await import('./projects.js');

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
  capabilities: ['execution'],
};

const unscopedWorkerAuth: AuthInfo = {
  ...scopedWorkerAuth,
  projectId: null,
};

describe('project routes', () => {
  beforeEach(() => {
    createProjectWithIntegrationsMock.mockReset();
    listProjectsMock.mockReset();
    getProjectMock.mockReset();
    deleteProjectMock.mockReset();
  });

  it('creates a project with integrations through the canonical request body', async () => {
    createProjectWithIntegrationsMock.mockResolvedValue({ project: project(), integrations: [] });
    const app = buildProjectTestServer();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/projects',
      payload: { name: 'API Project' },
    });

    expect(res.statusCode, res.body).toBe(201);
    expect(createProjectWithIntegrationsMock).toHaveBeenCalledWith(expect.anything(), { name: 'API Project' });
    await app.close();
  });

  it('lists every project only for admins', async () => {
    listProjectsMock.mockResolvedValue([project()]);
    const app = buildProjectTestServer();

    const res = await app.inject({ method: 'GET', url: '/v1/projects' });

    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toHaveLength(1);
    expect(listProjectsMock).toHaveBeenCalledOnce();
    await app.close();
  });

  it('limits a scoped project list to the exact project UUID', async () => {
    getProjectMock.mockResolvedValue(project());
    listProjectsMock.mockResolvedValue([project(), project({ id: 'project-2', slug: 'other-project' })]);
    const app = buildProjectTestServer(scopedWorkerAuth);

    const res = await app.inject({ method: 'GET', url: '/v1/projects' });

    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).map((item: { id: string }) => item.id)).toEqual(['project-1']);
    expect(getProjectMock).toHaveBeenCalledWith(expect.anything(), 'project-1');
    expect(listProjectsMock).not.toHaveBeenCalled();
    await app.close();
  });

  it('rejects an unscoped worker project list instead of fanning out', async () => {
    const app = buildProjectTestServer(unscopedWorkerAuth);

    const res = await app.inject({ method: 'GET', url: '/v1/projects' });

    expect(res.statusCode).toBe(403);
    expect(JSON.parse(res.body).error.code).toBe('forbidden');
    expect(listProjectsMock).not.toHaveBeenCalled();
    await app.close();
  });

  it('resolves a slug before checking scoped project access', async () => {
    getProjectMock.mockResolvedValue(project());
    const app = buildProjectTestServer(scopedWorkerAuth);

    const res = await app.inject({ method: 'GET', url: '/v1/projects/api-project' });

    expect(res.statusCode).toBe(200);
    expect(getProjectMock).toHaveBeenCalledWith(expect.anything(), 'api-project');
    await app.close();
  });

  it('rejects a scoped worker reading another project', async () => {
    getProjectMock.mockResolvedValue(project({ id: 'project-2', slug: 'other-project' }));
    const app = buildProjectTestServer(scopedWorkerAuth);

    const res = await app.inject({ method: 'GET', url: '/v1/projects/other-project' });

    expect(res.statusCode).toBe(403);
    expect(JSON.parse(res.body).error.code).toBe('forbidden');
    await app.close();
  });

  it('deletes an authorized project and returns 404 when it does not exist', async () => {
    getProjectMock.mockResolvedValueOnce(project()).mockResolvedValueOnce(null);
    deleteProjectMock.mockResolvedValueOnce(true);
    const app = buildProjectTestServer();

    const deleted = await app.inject({ method: 'DELETE', url: '/v1/projects/api-project' });
    const missing = await app.inject({ method: 'DELETE', url: '/v1/projects/missing-project' });

    expect(deleted.statusCode).toBe(204);
    expect(deleteProjectMock).toHaveBeenCalledWith(expect.anything(), 'project-1');
    expect(missing.statusCode).toBe(404);
    await app.close();
  });

  it('does not mount templates or legacy project subroutes', async () => {
    const app = buildProjectTestServer();

    const templates = await app.inject({ method: 'GET', url: '/v1/project-templates' });
    const tasks = await app.inject({ method: 'GET', url: '/v1/projects/project-1/tasks' });

    expect(templates.statusCode).toBe(404);
    expect(tasks.statusCode).toBe(404);
    await app.close();
  });
});

function buildProjectTestServer(identity: AuthInfo = adminAuth) {
  const app = Fastify({ logger: false });
  registerProjectRoutes(app, {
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
    config: {
      name: 'API Project',
      initialState: 'backlog',
      doneState: 'done',
      states: {
        backlog: { transitions: ['done'] },
        done: { transitions: [] },
      },
    },
    configYaml: 'states: {}',
    createdAt: new Date('2026-06-30T08:00:00.000Z'),
    updatedAt: new Date('2026-06-30T08:15:00.000Z'),
    ...overrides,
  };
}
