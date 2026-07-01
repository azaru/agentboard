import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import type {
  Project as CoreProject,
  ProjectIntegration as CoreProjectIntegration,
} from '@agentboard/core';
import type { AuthInfo } from '../auth.js';

const listProjectTemplatesMock = vi.fn();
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
    listProjectTemplates: listProjectTemplatesMock,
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

describe('project routes', () => {
  beforeEach(() => {
    listProjectTemplatesMock.mockReset();
    createProjectWithIntegrationsMock.mockReset();
    listProjectsMock.mockReset();
    getProjectMock.mockReset();
    deleteProjectMock.mockReset();
  });

  it('lists built-in project templates', async () => {
    listProjectTemplatesMock.mockReturnValue([{
      key: 'software-team',
      name: 'Software team',
      description: 'Default software delivery workflow.',
      defaultConfig: {
        initialState: 'backlog',
        doneState: 'done',
        states: {
          backlog: { transitions: ['done'] },
          done: { transitions: [] },
        },
      },
    }]);
    const app = buildProjectTestServer();

    const res = await app.inject({
      method: 'GET',
      url: '/v1/project-templates',
    });

    expect(res.statusCode, res.body).toBe(200);
    expect(JSON.parse(res.body)).toEqual([{
      key: 'software-team',
      name: 'Software team',
      description: 'Default software delivery workflow.',
      defaultConfig: {
        initialState: 'backlog',
        doneState: 'done',
        states: {
          backlog: { transitions: ['done'] },
          done: { transitions: [] },
        },
      },
    }]);
    await app.close();
  });

  it('creates a project with integrations through the canonical request body', async () => {
    createProjectWithIntegrationsMock.mockResolvedValue({
      project: project(),
      integrations: [integration()],
    });
    const app = buildProjectTestServer();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/projects',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        name: 'API Project',
        slug: 'api-project',
        templateKey: 'software-team',
        integrations: [{
          provider: 'jira',
          name: 'Jira',
          config: { projectKey: 'OPS' },
          credentials: { apiToken: 'secret' },
        }],
      }),
    });

    expect(res.statusCode, res.body).toBe(201);
    expect(JSON.parse(res.body)).toEqual({
      project: projectDto(),
      integrations: [integrationDto()],
    });
    expect(createProjectWithIntegrationsMock).toHaveBeenCalledWith(expect.anything(), {
      name: 'API Project',
      slug: 'api-project',
      templateKey: 'software-team',
      integrations: [{
        provider: 'jira',
        name: 'Jira',
        config: { projectKey: 'OPS' },
        credentials: { apiToken: 'secret' },
      }],
    });
    await app.close();
  });

  it('rejects invalid project create bodies before calling core', async () => {
    const app = buildProjectTestServer();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/projects',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        slug: 'missing-name',
      }),
    });

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error.code).toBe('bad_request');
    expect(createProjectWithIntegrationsMock).not.toHaveBeenCalled();
    await app.close();
  });

  it('lists projects as canonical DTOs', async () => {
    listProjectsMock.mockResolvedValue([project()]);
    const app = buildProjectTestServer();

    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects',
    });

    expect(res.statusCode, res.body).toBe(200);
    expect(JSON.parse(res.body)).toEqual([projectDto()]);
    expect(listProjectsMock).toHaveBeenCalledWith(expect.anything());
    await app.close();
  });

  it('gets a project by id or slug and returns 404 for missing projects', async () => {
    getProjectMock.mockResolvedValueOnce(project()).mockResolvedValueOnce(null);
    const app = buildProjectTestServer();

    const found = await app.inject({
      method: 'GET',
      url: '/v1/projects/api-project',
    });
    const missing = await app.inject({
      method: 'GET',
      url: '/v1/projects/missing-project',
    });

    expect(found.statusCode, found.body).toBe(200);
    expect(JSON.parse(found.body)).toEqual(projectDto());
    expect(missing.statusCode).toBe(404);
    expect(JSON.parse(missing.body).error).toMatchObject({
      code: 'not_found',
      message: "Project 'missing-project' not found",
    });
    expect(getProjectMock).toHaveBeenNthCalledWith(1, expect.anything(), 'api-project');
    expect(getProjectMock).toHaveBeenNthCalledWith(2, expect.anything(), 'missing-project');
    await app.close();
  });

  it('deletes projects and returns 404 when nothing was deleted', async () => {
    deleteProjectMock.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const app = buildProjectTestServer();

    const deleted = await app.inject({
      method: 'DELETE',
      url: '/v1/projects/api-project',
    });
    const missing = await app.inject({
      method: 'DELETE',
      url: '/v1/projects/missing-project',
    });

    expect(deleted.statusCode, deleted.body).toBe(204);
    expect(deleted.body).toBe('');
    expect(missing.statusCode).toBe(404);
    expect(JSON.parse(missing.body).error).toMatchObject({
      code: 'not_found',
      message: "Project 'missing-project' not found",
    });
    expect(deleteProjectMock).toHaveBeenNthCalledWith(1, expect.anything(), 'api-project');
    expect(deleteProjectMock).toHaveBeenNthCalledWith(2, expect.anything(), 'missing-project');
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
      if (auth.role === 'admin' && (auth.projectId === null || auth.projectId === projectId)) return true;
      reply.code(403).send({ error: { code: 'forbidden', message: 'Token is not scoped to this project' } });
      return false;
    },
    commentPlanners: [],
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

function projectDto() {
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
    createdAt: '2026-06-30T08:00:00.000Z',
    updatedAt: '2026-06-30T08:15:00.000Z',
  };
}

function integration(overrides: Partial<CoreProjectIntegration> = {}): CoreProjectIntegration {
  return {
    id: 'integration-1',
    projectId: 'project-1',
    provider: 'jira',
    name: 'Jira',
    config: { projectKey: 'OPS' },
    credentialsRef: null,
    hasCredentials: true,
    enabled: true,
    createdAt: new Date('2026-06-30T08:01:00.000Z'),
    updatedAt: new Date('2026-06-30T08:02:00.000Z'),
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
    credentialsRef: null,
    hasCredentials: true,
    enabled: true,
    createdAt: '2026-06-30T08:01:00.000Z',
    updatedAt: '2026-06-30T08:02:00.000Z',
  };
}
