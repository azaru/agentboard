import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import type {
  DocumentationSyncIssue as CoreDocumentationSyncIssue,
  RunContextEvidenceSnapshot,
} from '@agentboard/core';
import type { AuthInfo } from '../auth.js';

const getProjectMock = vi.fn();
const listProjectMemorySyncIssuesMock = vi.fn();
const listProjectRunEvidenceMock = vi.fn();
const getProjectRunEvidenceMock = vi.fn();

vi.mock('@agentboard/core', async () => {
  const actual = await vi.importActual<typeof import('@agentboard/core')>('@agentboard/core');
  return {
    ...actual,
    getProject: getProjectMock,
    getProjectRunEvidence: getProjectRunEvidenceMock,
    listProjectMemorySyncIssues: listProjectMemorySyncIssuesMock,
    listProjectRunEvidence: listProjectRunEvidenceMock,
  };
});

const { registerProjectMemoryRoutes } = await import('./projectMemory.js');

const adminAuth: AuthInfo = {
  id: 'admin-1',
  name: 'admin',
  role: 'admin',
  organizationId: null,
  projectId: null,
  capabilities: [],
};

describe('project memory routes', () => {
  beforeEach(() => {
    getProjectMock.mockReset();
    listProjectMemorySyncIssuesMock.mockReset();
    listProjectRunEvidenceMock.mockReset();
    getProjectRunEvidenceMock.mockReset();
  });

  it('lists memory sync issues with canonical filters and DTOs', async () => {
    getProjectMock.mockResolvedValue({ id: 'project-1' });
    listProjectMemorySyncIssuesMock.mockResolvedValue([memorySyncIssue()]);
    const app = buildMemoryTestServer();

    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects/api-project/memory/sync-issues?includeResolved=true&limit=20',
    });

    expect(res.statusCode, res.body).toBe(200);
    expect(JSON.parse(res.body)).toEqual([memorySyncIssueDto()]);
    expect(listProjectMemorySyncIssuesMock).toHaveBeenCalledWith(expect.anything(), {
      projectId: 'project-1',
      includeResolved: true,
      limit: 20,
    });
    await app.close();
  });

  it('lists project run evidence summaries with canonical filters and DTOs', async () => {
    getProjectMock.mockResolvedValue({ id: 'project-1' });
    listProjectRunEvidenceMock.mockResolvedValue([runEvidenceSnapshot()]);
    const app = buildMemoryTestServer();

    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects/api-project/run-evidence?limit=10',
    });

    expect(res.statusCode, res.body).toBe(200);
    expect(JSON.parse(res.body)).toEqual([runEvidenceSummaryDto()]);
    expect(listProjectRunEvidenceMock).toHaveBeenCalledWith(expect.anything(), {
      projectId: 'project-1',
      limit: 10,
    });
    await app.close();
  });

  it('gets a run evidence snapshot by run id', async () => {
    getProjectMock.mockResolvedValue({ id: 'project-1' });
    getProjectRunEvidenceMock.mockResolvedValue(runEvidenceSnapshot());
    const app = buildMemoryTestServer();

    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects/api-project/run-evidence/run-1',
    });

    expect(res.statusCode, res.body).toBe(200);
    expect(JSON.parse(res.body)).toEqual(runEvidenceSnapshotDto());
    expect(getProjectRunEvidenceMock).toHaveBeenCalledWith(expect.anything(), {
      projectId: 'project-1',
      runId: 'run-1',
    });
    await app.close();
  });

  it('rejects invalid memory sync issue filters before resolving the project', async () => {
    const app = buildMemoryTestServer();

    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects/api-project/memory/sync-issues?includeResolved=maybe',
    });

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error.code).toBe('bad_request');
    expect(getProjectMock).not.toHaveBeenCalled();
    expect(listProjectMemorySyncIssuesMock).not.toHaveBeenCalled();
    await app.close();
  });

  it('rejects invalid run evidence list filters before resolving the project', async () => {
    const app = buildMemoryTestServer();

    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects/api-project/run-evidence?limit=never',
    });

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error.code).toBe('bad_request');
    expect(getProjectMock).not.toHaveBeenCalled();
    expect(listProjectRunEvidenceMock).not.toHaveBeenCalled();
    await app.close();
  });

  it('returns 404 when the project cannot be resolved', async () => {
    getProjectMock.mockResolvedValue(null);
    const app = buildMemoryTestServer();

    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects/missing-project/run-evidence',
    });

    expect(res.statusCode).toBe(404);
    expect(JSON.parse(res.body).error).toMatchObject({
      code: 'not_found',
      message: "Project 'missing-project' not found",
    });
    expect(listProjectRunEvidenceMock).not.toHaveBeenCalled();
    await app.close();
  });

  it('enforces project access after resolving project identity', async () => {
    getProjectMock.mockResolvedValue({ id: 'project-2' });
    const app = buildMemoryTestServer({ ...adminAuth, projectId: 'project-1' });

    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects/api-project/run-evidence',
    });

    expect(res.statusCode).toBe(403);
    expect(JSON.parse(res.body).error.message).toContain('not scoped');
    expect(listProjectRunEvidenceMock).not.toHaveBeenCalled();
    await app.close();
  });
});

function buildMemoryTestServer(identity: AuthInfo = adminAuth) {
  const app = Fastify({ logger: false });
  registerProjectMemoryRoutes(app, {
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

function memorySyncIssue(): CoreDocumentationSyncIssue {
  return {
    id: 'sync-1',
    projectId: 'project-1',
    integrationId: 'integration-1',
    externalId: 'DOC-1',
    sourceType: 'documentation',
    severity: 'warning',
    message: 'Outdated upstream revision',
    details: { provider: 'confluence' },
    lastSeenAt: new Date('2026-06-30T08:20:00.000Z'),
    resolvedAt: null,
    createdAt: new Date('2026-06-30T08:10:00.000Z'),
    updatedAt: new Date('2026-06-30T08:20:00.000Z'),
  };
}

function memorySyncIssueDto() {
  return {
    id: 'sync-1',
    projectId: 'project-1',
    integrationId: 'integration-1',
    externalId: 'DOC-1',
    sourceType: 'documentation',
    severity: 'warning',
    message: 'Outdated upstream revision',
    details: { provider: 'confluence' },
    lastSeenAt: '2026-06-30T08:20:00.000Z',
    resolvedAt: null,
    createdAt: '2026-06-30T08:10:00.000Z',
    updatedAt: '2026-06-30T08:20:00.000Z',
  };
}

function runEvidenceSnapshot(): RunContextEvidenceSnapshot {
  return {
    id: 'snapshot-1',
    projectId: 'project-1',
    runId: 'run-1',
    taskId: 'task-1',
    sourceKeys: ['project.docs'],
    evidence: [{
      sourceKey: 'project.docs',
      provider: 'agentboard-context',
      kind: 'documentation',
      title: 'Context doc',
      content: 'Evidence content',
      score: 0.9,
      rawScore: 1.4,
      normalizedScore: 0.9,
      scoreReasons: ['raw_score_clamped_0_1'],
    }],
    documentation: [{
      id: 'doc-1',
      title: 'Context doc',
      url: 'https://docs.test/doc-1',
      spaceKey: 'ENG',
      score: 0.9,
      content: 'Evidence content',
    }],
    metadata: { contextSelection: { budgetTokens: 1024 } },
    renderedContext: '# Context\nExact payload',
    renderedContextHash: 'abc123',
    renderedContextBytes: 23,
    renderedContextTokensEstimate: 6,
    renderedContextRecordedAt: new Date('2026-06-29T10:00:00.000Z'),
    deliveredContextFiles: [{
      path: '.agentboard/context.md',
      content: '# Context',
      hash: 'def456',
      bytes: 9,
      tokensEstimate: 3,
    }],
    createdAt: new Date('2026-06-29T09:59:00.000Z'),
  };
}

function runEvidenceSummaryDto() {
  return {
    id: 'snapshot-1',
    projectId: 'project-1',
    runId: 'run-1',
    taskId: 'task-1',
    sourceKeys: ['project.docs'],
    evidenceCount: 1,
    documentationCount: 1,
    metadata: { contextSelection: { budgetTokens: 1024 } },
    renderedContextHash: 'abc123',
    renderedContextBytes: 23,
    renderedContextTokensEstimate: 6,
    renderedContextRecordedAt: '2026-06-29T10:00:00.000Z',
    createdAt: '2026-06-29T09:59:00.000Z',
  };
}

function runEvidenceSnapshotDto() {
  return {
    id: 'snapshot-1',
    projectId: 'project-1',
    runId: 'run-1',
    taskId: 'task-1',
    sourceKeys: ['project.docs'],
    metadata: { contextSelection: { budgetTokens: 1024 } },
    renderedContextHash: 'abc123',
    renderedContextBytes: 23,
    renderedContextTokensEstimate: 6,
    renderedContextRecordedAt: '2026-06-29T10:00:00.000Z',
    createdAt: '2026-06-29T09:59:00.000Z',
    evidence: [{
      sourceKey: 'project.docs',
      provider: 'agentboard-context',
      kind: 'documentation',
      title: 'Context doc',
      content: 'Evidence content',
      score: 0.9,
      rawScore: 1.4,
      normalizedScore: 0.9,
      scoreReasons: ['raw_score_clamped_0_1'],
    }],
    documentation: [{
      id: 'doc-1',
      title: 'Context doc',
      url: 'https://docs.test/doc-1',
      spaceKey: 'ENG',
      score: 0.9,
      content: 'Evidence content',
    }],
    renderedContext: '# Context\nExact payload',
    deliveredContextFiles: [{
      path: '.agentboard/context.md',
      content: '# Context',
      hash: 'def456',
      bytes: 9,
      tokensEstimate: 3,
    }],
  };
}
