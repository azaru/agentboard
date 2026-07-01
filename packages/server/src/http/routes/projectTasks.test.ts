import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import type { Project as CoreProject, Task as CoreTask } from '@agentboard/core';
import type { AuthInfo } from '../auth.js';

const getProjectMock = vi.fn();
const createTaskForProjectMock = vi.fn();
const listProjectTasksMock = vi.fn();
const claimNextProjectTaskMock = vi.fn();

vi.mock('@agentboard/core', async () => {
  const actual = await vi.importActual<typeof import('@agentboard/core')>('@agentboard/core');
  return {
    ...actual,
    claimNextProjectTask: claimNextProjectTaskMock,
    createTaskForProject: createTaskForProjectMock,
    getProject: getProjectMock,
    listProjectTasks: listProjectTasksMock,
  };
});

const { registerProjectTaskRoutes } = await import('./projectTasks.js');

const adminAuth: AuthInfo = {
  id: 'admin-1',
  name: 'admin',
  role: 'admin',
  organizationId: null,
  projectId: null,
  capabilities: [],
};

const adapterAuth: AuthInfo = {
  id: 'adapter-1',
  name: 'jira-adapter',
  role: 'adapter',
  organizationId: null,
  projectId: 'project-1',
  capabilities: [],
};

describe('project task routes', () => {
  beforeEach(() => {
    getProjectMock.mockReset();
    createTaskForProjectMock.mockReset();
    listProjectTasksMock.mockReset();
    claimNextProjectTaskMock.mockReset();
  });

  it('creates project tasks through the canonical request body', async () => {
    getProjectMock.mockResolvedValue(project());
    createTaskForProjectMock.mockResolvedValue(task({
      title: 'Implement route tests',
      description: 'Cover server task route contracts',
      state: 'ready',
      externalProvider: 'jira',
      externalId: 'OPS-42',
      metadata: automationMetadata(),
    }));
    const app = buildTaskTestServer();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/projects/api-project/tasks',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        title: 'Implement route tests',
        description: 'Cover server task route contracts',
        state: 'ready',
        externalProvider: 'jira',
        externalId: 'OPS-42',
        metadata: automationMetadata(),
      }),
    });

    expect(res.statusCode, res.body).toBe(201);
    expect(JSON.parse(res.body)).toEqual(taskDto({
      title: 'Implement route tests',
      description: 'Cover server task route contracts',
      state: 'ready',
      externalProvider: 'jira',
      externalId: 'OPS-42',
      metadata: automationMetadata(),
    }));
    expect(getProjectMock).toHaveBeenCalledWith(expect.anything(), 'api-project');
    expect(createTaskForProjectMock).toHaveBeenCalledWith(expect.anything(), 'project-1', {
      title: 'Implement route tests',
      description: 'Cover server task route contracts',
      state: 'ready',
      externalProvider: 'jira',
      externalId: 'OPS-42',
      metadata: automationMetadata(),
      actor: 'admin',
    });
    await app.close();
  });

  it('rejects invalid task create bodies before loading the project', async () => {
    const app = buildTaskTestServer();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/projects/api-project/tasks',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        description: 'missing title',
      }),
    });

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toMatchObject({
      code: 'bad_request',
      message: 'title is required',
    });
    expect(getProjectMock).not.toHaveBeenCalled();
    expect(createTaskForProjectMock).not.toHaveBeenCalled();
    await app.close();
  });

  it('forbids adapters from setting task metadata', async () => {
    getProjectMock.mockResolvedValue(project());
    const app = buildTaskTestServer(adapterAuth);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/projects/project-1/tasks',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        title: 'Imported task',
        metadata: automationMetadata(),
      }),
    });

    expect(res.statusCode).toBe(403);
    expect(JSON.parse(res.body).error).toMatchObject({
      code: 'forbidden',
      message: 'Adapters cannot set task metadata',
    });
    expect(getProjectMock).toHaveBeenCalledWith(expect.anything(), 'project-1');
    expect(createTaskForProjectMock).not.toHaveBeenCalled();
    await app.close();
  });

  it('lists project tasks using parsed canonical filters', async () => {
    getProjectMock.mockResolvedValue(project());
    listProjectTasksMock.mockResolvedValue([
      task({ state: 'ready', claimedBy: 'worker-1', externalProvider: 'jira' }),
    ]);
    const app = buildTaskTestServer();

    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects/api-project/tasks?state=ready&claimedBy=worker-1&externalProvider=jira&includeDeleted=true',
    });

    expect(res.statusCode, res.body).toBe(200);
    expect(JSON.parse(res.body)).toEqual([
      taskDto({ state: 'ready', claimedBy: 'worker-1', externalProvider: 'jira' }),
    ]);
    expect(getProjectMock).toHaveBeenCalledWith(expect.anything(), 'api-project');
    expect(listProjectTasksMock).toHaveBeenCalledWith(expect.anything(), 'project-1', {
      state: 'ready',
      claimedBy: 'worker-1',
      externalProvider: 'jira',
      includeDeleted: true,
    });
    await app.close();
  });

  it('rejects invalid task list queries before loading the project', async () => {
    const app = buildTaskTestServer();

    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects/api-project/tasks?includeDeleted=maybe',
    });

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toMatchObject({
      code: 'bad_request',
      message: 'Invalid task list query',
    });
    expect(getProjectMock).not.toHaveBeenCalled();
    expect(listProjectTasksMock).not.toHaveBeenCalled();
    await app.close();
  });

  it('rejects non-positive claim-next TTLs before calling core', async () => {
    getProjectMock.mockResolvedValue(project());
    const app = buildTaskTestServer();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/projects/api-project/tasks/claim-next',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        state: 'ready',
        worker: 'worker-1',
        ttlSeconds: 0,
      }),
    });

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toMatchObject({
      code: 'bad_request',
      message: 'ttlSeconds must be positive',
    });
    expect(getProjectMock).toHaveBeenCalledWith(expect.anything(), 'api-project');
    expect(claimNextProjectTaskMock).not.toHaveBeenCalled();
    await app.close();
  });
});

function buildTaskTestServer(identity: AuthInfo = adminAuth) {
  const app = Fastify({ logger: false });
  registerProjectTaskRoutes(app, {
    pool: {} as Pool,
    auth: () => async () => {},
    getAuth: () => identity,
    requireProjectAccess: (auth, projectId, reply) => {
      if (auth.role === 'admin') return true;
      if (auth.projectId === projectId) return true;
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
        backlog: { transitions: ['ready'] },
        ready: { transitions: ['done'] },
        done: { transitions: [] },
      },
    },
    configYaml: 'states: {}',
    createdAt: new Date('2026-06-30T08:00:00.000Z'),
    updatedAt: new Date('2026-06-30T08:15:00.000Z'),
    ...overrides,
  };
}

function task(overrides: Partial<CoreTask> = {}): CoreTask {
  return {
    id: 'task-1',
    projectId: 'project-1',
    key: '42',
    title: 'Review API contracts',
    description: 'Keep task route DTOs stable',
    state: 'backlog',
    metadata: {},
    externalProvider: null,
    externalId: null,
    externalDeletedAt: null,
    claimedBy: null,
    leaseExpiresAt: null,
    createdAt: new Date('2026-06-30T09:00:00.000Z'),
    updatedAt: new Date('2026-06-30T09:15:00.000Z'),
    ...overrides,
  };
}

function taskDto(overrides: Partial<CoreTask> = {}) {
  const value = task(overrides);
  return {
    id: value.id,
    projectId: 'project-1',
    key: value.key,
    title: value.title,
    description: value.description,
    state: value.state,
    metadata: value.metadata,
    externalProvider: value.externalProvider,
    externalId: value.externalId,
    externalDeletedAt: value.externalDeletedAt?.toISOString() ?? null,
    claimedBy: value.claimedBy,
    leaseExpiresAt: value.leaseExpiresAt?.toISOString() ?? null,
    createdAt: value.createdAt.toISOString(),
    updatedAt: value.updatedAt.toISOString(),
  };
}

function automationMetadata() {
  return {
    automation: {
      autoImplement: true,
      source: {
        provider: 'jira',
        kind: 'issue',
        value: 'OPS-42',
      },
    },
  };
}
