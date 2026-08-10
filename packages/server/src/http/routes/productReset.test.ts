import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AgentJobCompleteResponseSchema,
  AgentJobFailResponseSchema,
  AgentJobHeartbeatResponseSchema,
  CollaborativeEditApprovalResultSchema,
  CollaborativeEditSessionDetailSchema,
  CollaborativeEditSessionPublicSchema,
  ExecutionSessionSchema,
  RepositoryMappingSchema,
  RunnerPairingCreatedSchema,
  RunnerPairingExchangeResultSchema,
  RunnerRegistrationSchema,
} from '@agentboard/contracts';
import type { AuthInfo } from '../auth.js';
import {
  ProductResetHttpError,
  type ProductResetHttpService,
} from '../productResetService.js';
import { registerProductResetRoutes } from './productReset.js';

const admin: AuthInfo = {
  id: 'admin-key',
  name: 'admin',
  role: 'admin',
  organizationId: 'org-1',
  projectId: null,
  capabilities: [],
};

const worker: AuthInfo = {
  id: 'runner-key',
  name: 'runner',
  role: 'worker',
  organizationId: 'org-1',
  projectId: 'project-a',
  capabilities: ['collaborative_edit'],
};

describe('product-reset HTTP routes', () => {
  let service: ProductResetHttpService;
  let identity: AuthInfo;

  beforeEach(() => {
    identity = admin;
    service = {
      createCollaborativeEditSession: vi.fn().mockResolvedValue(collaborativeSession()),
      listCollaborativeEditSessions: vi.fn().mockResolvedValue([]),
      getCollaborativeEditSession: vi.fn().mockResolvedValue(collaborativeSession()),
      getCollaborativeEditWorkspace: vi.fn().mockResolvedValue(collaborativeDetail()),
      answerCollaborativeEditQuestion: vi.fn().mockResolvedValue(collaborativeDetail()),
      approveCollaborativeEdit: vi.fn().mockResolvedValue(collaborativeApproval()),
      createRunnerPairing: vi.fn().mockResolvedValue(pairingCreated()),
      exchangeRunnerPairing: vi.fn().mockResolvedValue(pairingExchange()),
      listRunners: vi.fn().mockResolvedValue([]),
      heartbeatRunner: vi.fn().mockResolvedValue(runnerRegistration()),
      registerRepository: vi.fn().mockResolvedValue(repositoryMapping()),
      listRepositories: vi.fn().mockResolvedValue([]),
      claimAgentJob: vi.fn().mockResolvedValue(null),
      heartbeatAgentJob: vi.fn().mockResolvedValue(jobHeartbeat()),
      completeAgentJob: vi.fn().mockResolvedValue(jobComplete()),
      failAgentJob: vi.fn().mockResolvedValue(jobFail()),
      createExecutionSession: vi.fn().mockResolvedValue(executionSession()),
      listExecutionSessions: vi.fn().mockResolvedValue([]),
      getExecutionSession: vi.fn().mockResolvedValue(executionSession()),
    };
  });

  it('creates a collaborative session with the canonical body and status', async () => {
    const app = buildTestServer(service, identity);
    const response = await app.inject({
      method: 'POST',
      url: '/v1/projects/project-a/collaborative-edit-sessions',
      payload: {
        stage: 'business_refinement',
        jiraIssue: {
          provider: 'jira',
          siteUrl: 'https://jira.example.test',
          projectKey: 'OPS',
          issueKey: 'OPS-1',
        },
        idempotencyKey: 'create-1',
      },
    });

    expect(response.statusCode).toBe(201);
    expect(() => CollaborativeEditSessionPublicSchema.parse(JSON.parse(response.body))).not.toThrow();
    expect(service.createCollaborativeEditSession).toHaveBeenCalledWith(expect.objectContaining({
      projectId: 'project-a',
      actor: { id: 'admin-key', name: 'admin', role: 'admin' },
    }));
    await app.close();
  });

  it('rejects malformed bodies before calling the service', async () => {
    const app = buildTestServer(service, identity);
    const response = await app.inject({
      method: 'POST',
      url: '/v1/projects/project-a/collaborative-edit-sessions',
      payload: { stage: 'wrong' },
    });

    expect(response.statusCode).toBe(400);
    expect(JSON.parse(response.body).error.code).toBe('bad_request');
    expect(service.createCollaborativeEditSession).not.toHaveBeenCalled();
    await app.close();
  });

  it('enforces strict project isolation for a scoped worker', async () => {
    identity = worker;
    const app = buildTestServer(service, identity);
    const response = await app.inject({
      method: 'POST',
      url: '/v1/projects/project-b/agent-jobs/claim',
      payload: {},
    });

    expect(response.statusCode).toBe(403);
    expect(service.claimAgentJob).not.toHaveBeenCalled();
    await app.close();
  });

  it('returns 204 for an empty claim and passes authenticated scope to the service', async () => {
    identity = worker;
    const app = buildTestServer(service, identity);
    const response = await app.inject({
      method: 'POST',
      url: '/v1/projects/project-a/agent-jobs/claim',
      payload: {},
    });

    expect(response.statusCode).toBe(204);
    expect(response.body).toBe('');
    expect(service.claimAgentJob).toHaveBeenCalledWith({
      projectId: 'project-a',
      apiKeyId: 'runner-key',
      capabilities: ['collaborative_edit'],
      input: {},
    });
    await app.close();
  });

  it('does not treat an empty worker capability list as unrestricted', async () => {
    identity = { ...worker, capabilities: [] };
    const app = buildTestServer(service, identity);
    const response = await app.inject({
      method: 'POST',
      url: '/v1/projects/project-a/agent-jobs/claim',
      payload: {},
    });

    expect(response.statusCode).toBe(403);
    expect(service.claimAgentJob).not.toHaveBeenCalled();
    await app.close();
  });

  it('binds runner heartbeat to the authenticated API key and path runner', async () => {
    identity = worker;
    const app = buildTestServer(service, identity);
    const response = await app.inject({
      method: 'POST',
      url: '/v1/projects/project-a/runners/runner-1/heartbeat',
      payload: {},
    });

    expect(response.statusCode).toBe(200);
    expect(() => RunnerRegistrationSchema.parse(JSON.parse(response.body))).not.toThrow();
    expect(service.heartbeatRunner).toHaveBeenCalledWith({
      projectId: 'project-a',
      runnerId: 'runner-1',
      apiKeyId: 'runner-key',
      capabilities: ['collaborative_edit'],
      input: {},
    });
    await app.close();
  });

  it('maps stale fences and Jira revision conflicts to 409 responses', async () => {
    const approve = service.approveCollaborativeEdit as ReturnType<typeof vi.fn>;
    approve.mockRejectedValueOnce(new ProductResetHttpError('stale_fence', 'Lease is stale'));
    const app = buildTestServer(service, identity);
    const stale = await app.inject({
      method: 'POST',
      url: '/v1/projects/project-a/collaborative-edit-sessions/session-1/approve',
      payload: { proposalId: 'proposal-1', expectedRevision: { revision: '1', hash: 'a'.repeat(64) }, idempotencyKey: 'approve-1' },
    });
    expect(stale.statusCode).toBe(409);
    expect(JSON.parse(stale.body).error.code).toBe('stale_fence');

    const create = service.createCollaborativeEditSession as ReturnType<typeof vi.fn>;
    create.mockRejectedValueOnce(new ProductResetHttpError('jira_revision_conflict', 'Jira changed'));
    const conflict = await app.inject({
      method: 'POST',
      url: '/v1/projects/project-a/collaborative-edit-sessions',
      payload: {
        stage: 'business_refinement',
        jiraIssue: {
          provider: 'jira',
          siteUrl: 'https://jira.example.test',
          projectKey: 'OPS',
          issueKey: 'OPS-1',
        },
        idempotencyKey: 'create-2',
      },
    });
    expect(conflict.statusCode).toBe(409);
    expect(JSON.parse(conflict.body).error.code).toBe('jira_revision_conflict');
    await app.close();
  });

  it('returns Jira revision drift as the canonical approval conflict result', async () => {
    const approve = service.approveCollaborativeEdit as ReturnType<typeof vi.fn>;
    approve.mockResolvedValueOnce({
      outcome: 'conflict',
      sessionId: 'session-1',
      status: 'draft_ready',
      expectedRevision: revision(),
      actualRevision: { revision: '2', hash: 'b'.repeat(64) },
    });
    const app = buildTestServer(service, identity);
    const response = await app.inject({
      method: 'POST',
      url: '/v1/projects/project-a/collaborative-edit-sessions/session-1/approve',
      payload: { proposalId: 'proposal-1', expectedRevision: revision(), idempotencyKey: 'approve-drift' },
    });

    expect(response.statusCode).toBe(200);
    expect(() => CollaborativeEditApprovalResultSchema.parse(JSON.parse(response.body))).not.toThrow();
    expect(JSON.parse(response.body)).toMatchObject({ outcome: 'conflict', status: 'draft_ready' });
    await app.close();
  });

  it('keeps pairing exchange unauthenticated and returns 201', async () => {
    const app = buildTestServer(service, identity);
    const response = await app.inject({
      method: 'POST',
      url: '/v1/runner-pairings/exchange',
      payload: {
        pairingCode: 'one-time-code',
        runnerKey: 'runner-key',
        name: 'Runner',
        runnerVersion: '1.0.0',
        protocolVersion: '1',
        capabilities: [{ kind: 'collaborative_edit', stages: ['business_refinement'] }],
      },
    });

    expect(response.statusCode).toBe(201);
    expect(() => RunnerPairingExchangeResultSchema.parse(JSON.parse(response.body))).not.toThrow();
    expect(service.exchangeRunnerPairing).toHaveBeenCalledWith(expect.objectContaining({
      input: expect.objectContaining({ pairingCode: 'one-time-code' }),
    }));
    await app.close();
  });

  it('returns canonical approval, workspace, repository, execution and job mutation DTOs', async () => {
    const app = buildTestServer(service, identity);
    const approved = await app.inject({
      method: 'POST',
      url: '/v1/projects/project-a/collaborative-edit-sessions/session-1/approve',
      payload: { proposalId: 'proposal-1', expectedRevision: { revision: '1', hash: 'a'.repeat(64) }, idempotencyKey: 'approve-1' },
    });
    const workspace = await app.inject({
      method: 'GET',
      url: '/v1/projects/project-a/collaborative-edit-sessions/session-1/workspace',
    });
    const repository = await app.inject({
      method: 'POST',
      url: '/v1/projects/project-a/repositories',
      payload: {
        repository: {
          provider: 'github',
          owner: 'acme',
          name: 'app',
        },
        mappingKey: 'default',
      },
    });
    const execution = await app.inject({
      method: 'POST',
      url: '/v1/projects/project-a/execution-sessions',
      payload: {
        stage: 'implementation',
        jiraIssue: jiraLocator(),
        idempotencyKey: 'execution-1',
      },
    });
    const pairing = await app.inject({
      method: 'POST',
      url: '/v1/projects/project-a/runner-pairings',
      payload: { name: 'Runner' },
    });

    expect(approved.statusCode).toBe(200);
    expect(() => CollaborativeEditApprovalResultSchema.parse(JSON.parse(approved.body))).not.toThrow();
    expect(workspace.statusCode).toBe(200);
    expect(() => CollaborativeEditSessionDetailSchema.parse(JSON.parse(workspace.body))).not.toThrow();
    expect(repository.statusCode).toBe(201);
    expect(() => RepositoryMappingSchema.parse(JSON.parse(repository.body))).not.toThrow();
    expect(execution.statusCode).toBe(201);
    expect(() => ExecutionSessionSchema.parse(JSON.parse(execution.body))).not.toThrow();
    expect(service.createExecutionSession).toHaveBeenCalledWith(expect.objectContaining({
      input: expect.objectContaining({ jiraIssue: jiraLocator() }),
    }));
    expect(pairing.statusCode).toBe(201);
    expect(() => RunnerPairingCreatedSchema.parse(JSON.parse(pairing.body))).not.toThrow();
    await app.close();

    identity = worker;
    const workerApp = buildTestServer(service, identity);
    const heartbeat = await workerApp.inject({
      method: 'POST',
      url: '/v1/projects/project-a/agent-jobs/job-1/heartbeat',
      payload: { lease: lease() },
    });
    const complete = await workerApp.inject({
      method: 'POST',
      url: '/v1/projects/project-a/agent-jobs/job-1/complete',
      payload: { lease: lease(), result: { kind: 'execution_failed', error: 'runner failed', retryable: true } },
    });
    const failed = await workerApp.inject({
      method: 'POST',
      url: '/v1/projects/project-a/agent-jobs/job-1/fail',
      payload: { lease: lease(), error: 'runner failed', retryable: true },
    });
    expect(heartbeat.statusCode).toBe(200);
    expect(() => AgentJobHeartbeatResponseSchema.parse(JSON.parse(heartbeat.body))).not.toThrow();
    expect(complete.statusCode).toBe(200);
    expect(() => AgentJobCompleteResponseSchema.parse(JSON.parse(complete.body))).not.toThrow();
    expect(failed.statusCode).toBe(200);
    expect(() => AgentJobFailResponseSchema.parse(JSON.parse(failed.body))).not.toThrow();
    await workerApp.close();
  });
});

function buildTestServer(service: ProductResetHttpService, identity: AuthInfo) {
  const app = Fastify({ logger: false });
  registerProductResetRoutes(app, {
    service,
    auth: () => async (request) => {
      (request as typeof request & { auth: AuthInfo }).auth = identity;
    },
    getAuth: () => identity,
    requireProductResetProjectAccess: (auth, projectId, reply) => {
      if (auth.role === 'admin' || auth.projectId === projectId) return true;
      reply.code(403).send({ error: { code: 'forbidden', message: 'Token is not scoped to this project' } });
      return false;
    },
  });
  return app;
}

const timestamp = '2026-08-10T12:00:00.000Z';

function jiraIssue() {
  return {
    provider: 'jira' as const,
    siteUrl: 'https://jira.example.test',
    projectKey: 'OPS',
    issueId: '100',
    issueKey: 'OPS-1',
  };
}

function jiraLocator() {
  return {
    provider: 'jira' as const,
    siteUrl: 'https://jira.example.test',
    projectKey: 'OPS',
    issueKey: 'OPS-1',
  };
}

function revision() {
  return { revision: '1', hash: 'a'.repeat(64) };
}

function collaborativeSession() {
  return {
    id: 'session-1',
    projectId: 'project-a',
    stage: 'business_refinement' as const,
    status: 'draft_ready' as const,
    jiraIssue: jiraIssue(),
    jiraRevision: revision(),
    workspaceUrl: 'https://agentboard.example.test/workspaces/session-1',
    activeJobId: null,
    openQuestionId: null,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

function collaborativeDetail() {
  return {
    ...collaborativeSession(),
    conversation: [],
    evidence: [],
    proposal: null,
    failure: null,
  };
}

function collaborativeApproval() {
  return {
    outcome: 'accepted' as const,
    sessionId: 'session-1',
    status: 'publishing' as const,
    outboxJobId: 'outbox-1',
    publishedAgainst: revision(),
  };
}

function pairingCreated() {
  return {
    pairingId: 'pair-1',
    pairingCode: 'one-time-code',
    expiresAt: timestamp,
  };
}

function runnerRegistration() {
  return {
    id: 'runner-1',
    projectId: 'project-a',
    runnerKey: 'runner-key',
    name: 'Runner',
    runnerVersion: '1.0.0',
    protocolVersion: '1',
    capabilities: [{ kind: 'collaborative_edit' as const, stages: ['business_refinement' as const] }],
    status: 'active' as const,
    lastSeenAt: timestamp,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

function pairingExchange() {
  return {
    runner: runnerRegistration(),
    runnerToken: 'runner-token',
  };
}

function repositoryMapping() {
  return {
    id: 'mapping-1',
    projectId: 'project-a',
    repository: {
      provider: 'github' as const,
      repositoryId: 'repo-1',
      owner: 'acme',
      name: 'app',
      fullName: 'acme/app',
    },
    mappingKey: 'default',
    enabled: true,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

function executionSession() {
  return {
    id: 'execution-1',
    projectId: 'project-a',
    stage: 'implementation' as const,
    status: 'queued' as const,
    jiraIssue: jiraIssue(),
    jiraRevision: revision(),
    activeJobId: null,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

function lease() {
  return {
    ownerId: 'runner-key',
    fencingToken: 'fence-1',
    expiresAt: '2026-08-10T12:30:00.000Z',
  };
}

function jobHeartbeat() {
  return { lease: lease() };
}

function jobComplete() {
  return {
    status: 'succeeded' as const,
    result: { kind: 'execution_failed' as const, error: 'runner failed', retryable: true },
  };
}

function jobFail() {
  return { status: 'failed' as const, error: 'runner failed', retryable: true };
}
