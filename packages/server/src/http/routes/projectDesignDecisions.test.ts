import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import type { DesignDecision as CoreDesignDecision } from '@agentboard/core';
import type { AuthInfo } from '../auth.js';

const getProjectMock = vi.fn();
const listProjectDesignDecisionsMock = vi.fn();
const getProjectDesignDecisionMock = vi.fn();
const createProjectDesignDecisionMock = vi.fn();
const updateProjectDesignDecisionMock = vi.fn();
const publishDesignDecisionMock = vi.fn();

vi.mock('@agentboard/core', async () => {
  const actual = await vi.importActual<typeof import('@agentboard/core')>('@agentboard/core');
  return {
    ...actual,
    createProjectDesignDecision: createProjectDesignDecisionMock,
    getProject: getProjectMock,
    getProjectDesignDecision: getProjectDesignDecisionMock,
    listProjectDesignDecisions: listProjectDesignDecisionsMock,
    publishDesignDecision: publishDesignDecisionMock,
    updateProjectDesignDecision: updateProjectDesignDecisionMock,
  };
});

const { registerProjectDesignDecisionRoutes } = await import('./projectDesignDecisions.js');

const adminAuth: AuthInfo = {
  id: 'admin-1',
  name: 'admin',
  role: 'admin',
  organizationId: null,
  projectId: null,
  capabilities: [],
};

describe('project design decision routes', () => {
  beforeEach(() => {
    getProjectMock.mockReset();
    listProjectDesignDecisionsMock.mockReset();
    getProjectDesignDecisionMock.mockReset();
    createProjectDesignDecisionMock.mockReset();
    updateProjectDesignDecisionMock.mockReset();
    publishDesignDecisionMock.mockReset();
  });

  it('lists project-scoped design decisions with canonical filters and DTOs', async () => {
    getProjectMock.mockResolvedValue({ id: 'project-1' });
    listProjectDesignDecisionsMock.mockResolvedValue([designDecision()]);
    const app = buildDesignDecisionTestServer();

    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects/api-project/design-decisions?query=context&area=runner&status=accepted&limit=25',
    });

    expect(res.statusCode, res.body).toBe(200);
    expect(JSON.parse(res.body)).toEqual([designDecisionDto()]);
    expect(getProjectMock).toHaveBeenCalledWith(expect.anything(), 'api-project');
    expect(listProjectDesignDecisionsMock).toHaveBeenCalledWith(expect.anything(), {
      projectId: 'project-1',
      query: 'context',
      area: 'runner',
      status: 'accepted',
      limit: 25,
    });
    await app.close();
  });

  it('gets a project design decision by key as a canonical DTO', async () => {
    getProjectMock.mockResolvedValue({ id: 'project-1' });
    getProjectDesignDecisionMock.mockResolvedValue(designDecision());
    const app = buildDesignDecisionTestServer();

    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects/api-project/design-decisions/adr-context',
    });

    expect(res.statusCode, res.body).toBe(200);
    expect(JSON.parse(res.body)).toEqual(designDecisionDto());
    expect(getProjectDesignDecisionMock).toHaveBeenCalledWith(expect.anything(), {
      projectId: 'project-1',
      key: 'adr-context',
    });
    await app.close();
  });

  it('creates a design decision with the authenticated actor', async () => {
    getProjectMock.mockResolvedValue({ id: 'project-1' });
    createProjectDesignDecisionMock.mockResolvedValue(designDecision({
      id: 'decision-2',
      key: 'adr-new-context',
      title: 'New context',
      createdBy: 'admin',
      updatedBy: 'admin',
    }));
    const app = buildDesignDecisionTestServer();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/projects/api-project/design-decisions',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        key: 'adr-new-context',
        title: 'New context',
        decisionType: 'architecture',
        areaKeys: ['runner'],
        context: 'Workers need exact context.',
        decision: 'Persist rendered context.',
        consequences: 'Auditable runs.',
        constraints: 'No raw secrets.',
        sourceLinks: ['https://example.test/adr-new-context'],
      }),
    });

    expect(res.statusCode, res.body).toBe(201);
    expect(JSON.parse(res.body)).toMatchObject({
      id: 'decision-2',
      key: 'adr-new-context',
      createdBy: 'admin',
      updatedBy: 'admin',
    });
    expect(createProjectDesignDecisionMock).toHaveBeenCalledWith(expect.anything(), {
      projectId: 'project-1',
      decision: {
        key: 'adr-new-context',
        title: 'New context',
        decisionType: 'architecture',
        areaKeys: ['runner'],
        context: 'Workers need exact context.',
        decision: 'Persist rendered context.',
        consequences: 'Auditable runs.',
        constraints: 'No raw secrets.',
        sourceLinks: ['https://example.test/adr-new-context'],
        actor: 'admin',
      },
    });
    await app.close();
  });

  it('updates a design decision with the authenticated actor', async () => {
    getProjectMock.mockResolvedValue({ id: 'project-1' });
    updateProjectDesignDecisionMock.mockResolvedValue(designDecision({
      status: 'deprecated',
      updatedBy: 'admin',
    }));
    const app = buildDesignDecisionTestServer();

    const res = await app.inject({
      method: 'PATCH',
      url: '/v1/projects/api-project/design-decisions/adr-context',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        status: 'deprecated',
        consequences: 'Superseded by a new ADR.',
      }),
    });

    expect(res.statusCode, res.body).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({
      key: 'adr-context',
      status: 'deprecated',
      updatedBy: 'admin',
    });
    expect(updateProjectDesignDecisionMock).toHaveBeenCalledWith(expect.anything(), {
      projectId: 'project-1',
      key: 'adr-context',
      decision: {
        status: 'deprecated',
        consequences: 'Superseded by a new ADR.',
        actor: 'admin',
      },
    });
    await app.close();
  });

  it('rejects invalid update bodies before calling core writes', async () => {
    getProjectMock.mockResolvedValue({ id: 'project-1' });
    const app = buildDesignDecisionTestServer();

    const res = await app.inject({
      method: 'PATCH',
      url: '/v1/projects/api-project/design-decisions/adr-context',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        status: 'unknown',
      }),
    });

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error.code).toBe('bad_request');
    expect(updateProjectDesignDecisionMock).not.toHaveBeenCalled();
    await app.close();
  });

  it('publishes a design decision and returns the updated decision DTO', async () => {
    getProjectMock.mockResolvedValue({ id: 'project-1' });
    publishDesignDecisionMock.mockResolvedValue(designDecision({
      confluencePublishKey: 'docs:agentboard:adr:adr-context',
      updatedBy: 'admin',
    }));
    const app = buildDesignDecisionTestServer();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/projects/api-project/design-decisions/adr-context/publish',
    });

    expect(res.statusCode, res.body).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({
      key: 'adr-context',
      confluencePublishKey: 'docs:agentboard:adr:adr-context',
    });
    expect(publishDesignDecisionMock).toHaveBeenCalledWith(
      expect.anything(),
      'project-1',
      'adr-context',
      'admin',
    );
    await app.close();
  });

  it('rejects invalid list filters before resolving the project', async () => {
    const app = buildDesignDecisionTestServer();

    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects/api-project/design-decisions?limit=never',
    });

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error.code).toBe('bad_request');
    expect(getProjectMock).not.toHaveBeenCalled();
    expect(listProjectDesignDecisionsMock).not.toHaveBeenCalled();
    await app.close();
  });

  it('returns 404 when the project cannot be resolved', async () => {
    getProjectMock.mockResolvedValue(null);
    const app = buildDesignDecisionTestServer();

    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects/missing-project/design-decisions',
    });

    expect(res.statusCode).toBe(404);
    expect(JSON.parse(res.body).error).toMatchObject({
      code: 'not_found',
      message: "Project 'missing-project' not found",
    });
    expect(listProjectDesignDecisionsMock).not.toHaveBeenCalled();
    await app.close();
  });

  it('enforces project access after resolving project identity', async () => {
    getProjectMock.mockResolvedValue({ id: 'project-2' });
    const app = buildDesignDecisionTestServer({ ...adminAuth, projectId: 'project-1' });

    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects/api-project/design-decisions',
    });

    expect(res.statusCode).toBe(403);
    expect(JSON.parse(res.body).error.message).toContain('not scoped');
    expect(listProjectDesignDecisionsMock).not.toHaveBeenCalled();
    await app.close();
  });

  it('rejects invalid create bodies before calling core writes', async () => {
    getProjectMock.mockResolvedValue({ id: 'project-1' });
    const app = buildDesignDecisionTestServer();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/projects/api-project/design-decisions',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        key: 'adr-context',
        title: 'Context is explicit',
      }),
    });

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error.code).toBe('bad_request');
    expect(createProjectDesignDecisionMock).not.toHaveBeenCalled();
    await app.close();
  });
});

function buildDesignDecisionTestServer(identity: AuthInfo = adminAuth) {
  const app = Fastify({ logger: false });
  registerProjectDesignDecisionRoutes(app, {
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

function designDecision(overrides: Partial<CoreDesignDecision> = {}): CoreDesignDecision {
  return {
    id: 'decision-1',
    projectId: 'project-1',
    integrationId: null,
    externalId: 'ADR-001',
    key: 'adr-context',
    title: 'Context is explicit',
    status: 'accepted',
    decisionType: 'architecture',
    areaKeys: ['runner'],
    context: 'Workers need exact context.',
    decision: 'Persist rendered context.',
    consequences: 'HTTP responses expose ISO timestamps.',
    constraints: 'No Date objects on wire DTOs.',
    supersedesKey: null,
    sourceLinks: ['https://example.test/adr-context'],
    confluencePublishKey: null,
    sourceUrl: 'https://example.test/confluence/1',
    sourceVersionNumber: 3,
    sourceUpdatedAt: new Date('2026-06-30T08:00:00.000Z'),
    lastSyncedAt: new Date('2026-06-30T08:05:00.000Z'),
    contentHash: 'sha256:abc123',
    deletedAt: null,
    decidedAt: new Date('2026-06-29T10:00:00.000Z'),
    lastVerifiedAt: null,
    createdBy: 'admin',
    updatedBy: 'admin',
    createdAt: new Date('2026-06-29T09:00:00.000Z'),
    updatedAt: new Date('2026-06-30T08:05:00.000Z'),
    ...overrides,
  };
}

function designDecisionDto() {
  return {
    id: 'decision-1',
    projectId: 'project-1',
    integrationId: null,
    externalId: 'ADR-001',
    key: 'adr-context',
    title: 'Context is explicit',
    status: 'accepted',
    decisionType: 'architecture',
    areaKeys: ['runner'],
    context: 'Workers need exact context.',
    decision: 'Persist rendered context.',
    consequences: 'HTTP responses expose ISO timestamps.',
    constraints: 'No Date objects on wire DTOs.',
    supersedesKey: null,
    sourceLinks: ['https://example.test/adr-context'],
    confluencePublishKey: null,
    sourceUrl: 'https://example.test/confluence/1',
    sourceVersionNumber: 3,
    sourceUpdatedAt: '2026-06-30T08:00:00.000Z',
    lastSyncedAt: '2026-06-30T08:05:00.000Z',
    contentHash: 'sha256:abc123',
    deletedAt: null,
    decidedAt: '2026-06-29T10:00:00.000Z',
    lastVerifiedAt: null,
    createdBy: 'admin',
    updatedBy: 'admin',
    createdAt: '2026-06-29T09:00:00.000Z',
    updatedAt: '2026-06-30T08:05:00.000Z',
  };
}
