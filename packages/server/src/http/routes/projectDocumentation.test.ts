import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import type {
  DocumentationDocument as CoreDocumentationDocument,
  DocumentationSearchResult as CoreDocumentationSearchResult,
} from '@agentboard/core';
import type { AuthInfo } from '../auth.js';

const getProjectMock = vi.fn();
const searchProjectDocumentationMock = vi.fn();
const getProjectDocumentationDocumentMock = vi.fn();

vi.mock('@agentboard/core', async () => {
  const actual = await vi.importActual<typeof import('@agentboard/core')>('@agentboard/core');
  return {
    ...actual,
    getProject: getProjectMock,
    getProjectDocumentationDocument: getProjectDocumentationDocumentMock,
    searchProjectDocumentation: searchProjectDocumentationMock,
  };
});

const { registerProjectDocumentationRoutes } = await import('./projectDocumentation.js');

const adminAuth: AuthInfo = {
  id: 'admin-1',
  name: 'admin',
  role: 'admin',
  organizationId: null,
  projectId: null,
  capabilities: [],
};

describe('project documentation routes', () => {
  beforeEach(() => {
    getProjectMock.mockReset();
    searchProjectDocumentationMock.mockReset();
    getProjectDocumentationDocumentMock.mockReset();
  });

  it('searches project documentation with canonical filters and DTOs', async () => {
    getProjectMock.mockResolvedValue({ id: 'project-1' });
    searchProjectDocumentationMock.mockResolvedValue([documentationSearchResult()]);
    const app = buildDocumentationTestServer();

    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects/api-project/documentation?query=billing&limit=3',
    });

    expect(res.statusCode, res.body).toBe(200);
    expect(JSON.parse(res.body)).toEqual([documentationSearchResult()]);
    expect(getProjectMock).toHaveBeenCalledWith(expect.anything(), 'api-project');
    expect(searchProjectDocumentationMock).toHaveBeenCalledWith(expect.anything(), {
      projectId: 'project-1',
      query: 'billing',
      limit: 3,
    });
    await app.close();
  });

  it('gets a documentation document by project and document id', async () => {
    getProjectMock.mockResolvedValue({ id: 'project-1' });
    getProjectDocumentationDocumentMock.mockResolvedValue(documentationDocument());
    const app = buildDocumentationTestServer();

    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects/api-project/documentation/doc-1',
    });

    expect(res.statusCode, res.body).toBe(200);
    expect(JSON.parse(res.body)).toEqual(documentationDocumentDto());
    expect(getProjectDocumentationDocumentMock).toHaveBeenCalledWith(expect.anything(), {
      projectId: 'project-1',
      documentId: 'doc-1',
    });
    await app.close();
  });

  it('rejects invalid search query before resolving the project', async () => {
    const app = buildDocumentationTestServer();

    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects/api-project/documentation?limit=never',
    });

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error.code).toBe('bad_request');
    expect(getProjectMock).not.toHaveBeenCalled();
    expect(searchProjectDocumentationMock).not.toHaveBeenCalled();
    await app.close();
  });

  it('returns 404 when the project cannot be resolved', async () => {
    getProjectMock.mockResolvedValue(null);
    const app = buildDocumentationTestServer();

    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects/missing-project/documentation',
    });

    expect(res.statusCode).toBe(404);
    expect(JSON.parse(res.body).error).toMatchObject({
      code: 'not_found',
      message: "Project 'missing-project' not found",
    });
    expect(searchProjectDocumentationMock).not.toHaveBeenCalled();
    await app.close();
  });

  it('enforces project access after resolving project identity', async () => {
    getProjectMock.mockResolvedValue({ id: 'project-2' });
    const app = buildDocumentationTestServer({ ...adminAuth, projectId: 'project-1' });

    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects/api-project/documentation',
    });

    expect(res.statusCode).toBe(403);
    expect(JSON.parse(res.body).error.message).toContain('not scoped');
    expect(searchProjectDocumentationMock).not.toHaveBeenCalled();
    await app.close();
  });
});

function buildDocumentationTestServer(identity: AuthInfo = adminAuth) {
  const app = Fastify({ logger: false });
  registerProjectDocumentationRoutes(app, {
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

function documentationSearchResult(): CoreDocumentationSearchResult {
  return {
    id: 'doc-1',
    title: 'Billing guide',
    url: 'https://example.test/doc-1',
    spaceKey: 'ENG',
    score: 0.75,
    content: '# Billing guide',
  };
}

function documentationDocument(overrides: Partial<CoreDocumentationDocument> = {}): CoreDocumentationDocument {
  return {
    id: 'doc-1',
    projectId: 'project-1',
    integrationId: 'integration-1',
    externalId: '12345',
    spaceKey: 'ENG',
    title: 'Billing guide',
    url: 'https://example.test/doc-1',
    labels: ['billing', 'architecture'],
    versionNumber: 7,
    sourceUpdatedAt: new Date('2026-06-30T08:00:00.000Z'),
    bodyStorage: '<p>Billing guide</p>',
    bodyMarkdown: '# Billing guide',
    metadata: { author: 'agentboard' },
    deletedAt: null,
    publishKey: null,
    createdAt: new Date('2026-06-29T08:00:00.000Z'),
    updatedAt: new Date('2026-06-30T08:05:00.000Z'),
    ...overrides,
  };
}

function documentationDocumentDto() {
  return {
    id: 'doc-1',
    projectId: 'project-1',
    integrationId: 'integration-1',
    externalId: '12345',
    spaceKey: 'ENG',
    title: 'Billing guide',
    url: 'https://example.test/doc-1',
    labels: ['billing', 'architecture'],
    versionNumber: 7,
    sourceUpdatedAt: '2026-06-30T08:00:00.000Z',
    bodyStorage: '<p>Billing guide</p>',
    bodyMarkdown: '# Billing guide',
    metadata: { author: 'agentboard' },
    deletedAt: null,
    publishKey: null,
    createdAt: '2026-06-29T08:00:00.000Z',
    updatedAt: '2026-06-30T08:05:00.000Z',
  };
}
