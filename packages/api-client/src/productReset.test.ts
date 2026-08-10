import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentBoardApiClient } from './client.js';

const jiraIssue = {
  provider: 'jira' as const,
  siteUrl: 'https://acme.atlassian.net',
  projectKey: 'APP',
  issueKey: 'APP-1',
  issueId: '1001',
};
const jiraLocator = {
  provider: 'jira' as const,
  siteUrl: jiraIssue.siteUrl,
  projectKey: jiraIssue.projectKey,
  issueKey: jiraIssue.issueKey,
};

const revision = {
  revision: '17',
  hash: 'sha256:issue-17',
};

const repository = {
  provider: 'github' as const,
  repositoryId: 'repo-1',
  owner: 'acme',
  name: 'payments',
  fullName: 'acme/payments',
  webUrl: 'https://github.com/acme/payments',
  defaultBranch: 'main',
};
const repositoryLocator = {
  provider: 'github' as const,
  owner: repository.owner,
  name: repository.name,
};

const timestamps = {
  createdAt: '2026-08-10T10:00:00.000Z',
  updatedAt: '2026-08-10T10:05:00.000Z',
};

describe('product-reset API client resources', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('uses project-scoped collaborative edit routes and validates each response', async () => {
    const session = collaborativeSessionBody();
    const workspace = collaborativeWorkspaceBody();
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse(201, session))
      .mockResolvedValueOnce(jsonResponse(200, [session]))
      .mockResolvedValueOnce(jsonResponse(200, session))
      .mockResolvedValueOnce(jsonResponse(200, workspace))
      .mockResolvedValueOnce(jsonResponse(200, workspace))
      .mockResolvedValueOnce(jsonResponse(200, {
        outcome: 'accepted',
        sessionId: 'session-1',
        status: 'publishing',
        outboxJobId: 'outbox-1',
        publishedAgainst: revision,
      }));
    const client = new AgentBoardApiClient('http://agentboard.test', 'test-token');

    await client.createCollaborativeEditSession('project-1', {
      stage: 'business_refinement',
      jiraIssue: jiraLocator,
      idempotencyKey: 'session-create-1',
    });
    await client.listCollaborativeEditSessions('project-1', {
      jiraIssueId: '1001',
      jiraIssueKey: 'APP-1',
      stage: 'business_refinement',
      status: 'queued',
    });
    await client.getCollaborativeEditSession('project-1', 'session-1');
    await client.getCollaborativeEditWorkspace('project-1', 'session-1');
    await client.answerCollaborativeEditQuestion('project-1', 'session-1', {
      questionId: 'question-1',
      answer: 'The operations manager owns this flow.',
      idempotencyKey: 'answer-1',
    });
    await client.approveCollaborativeEdit('project-1', 'session-1', {
      proposalId: 'proposal-1',
      expectedRevision: revision,
      idempotencyKey: 'approve-1',
    });

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'http://agentboard.test/v1/projects/project-1/collaborative-edit-sessions',
      'http://agentboard.test/v1/projects/project-1/collaborative-edit-sessions?jiraIssueId=1001&jiraIssueKey=APP-1&stage=business_refinement&status=queued',
      'http://agentboard.test/v1/projects/project-1/collaborative-edit-sessions/session-1',
      'http://agentboard.test/v1/projects/project-1/collaborative-edit-sessions/session-1/workspace',
      'http://agentboard.test/v1/projects/project-1/collaborative-edit-sessions/session-1/answer',
      'http://agentboard.test/v1/projects/project-1/collaborative-edit-sessions/session-1/approve',
    ]);
    expect(fetchMock.mock.calls[0]?.[1]).toEqual(expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({
        stage: 'business_refinement',
        jiraIssue: jiraLocator,
        idempotencyKey: 'session-create-1',
      }),
    }));
  });

  it('uses runner pairing, runner administration, and repository routes', async () => {
    const runner = runnerBody();
    const mapping = repositoryMappingBody();
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse(201, {
        pairingId: 'pairing-1',
        pairingCode: 'PAIR-123',
        expiresAt: '2026-08-10T11:00:00.000Z',
      }))
      .mockResolvedValueOnce(jsonResponse(201, {
        runner,
        runnerToken: 'runner-token-1',
      }))
      .mockResolvedValueOnce(jsonResponse(200, [runner]))
      .mockResolvedValueOnce(jsonResponse(200, runner))
      .mockResolvedValueOnce(jsonResponse(201, mapping))
      .mockResolvedValueOnce(jsonResponse(200, [mapping]));
    const client = new AgentBoardApiClient('http://agentboard.test');

    await client.createRunnerPairing('project-1', { name: 'Customer runner' });
    await client.exchangeRunnerPairing({
      pairingCode: 'PAIR-123',
      runnerKey: 'runner-key-1',
      name: 'Customer runner',
      runnerVersion: '0.1.0',
      protocolVersion: '1',
      capabilities: [{ kind: 'collaborative_edit', stages: ['business_refinement'] }],
    });
    await client.listRunners('project-1');
    await client.heartbeatRunner('project-1', 'runner-1', {
      capabilities: [{ kind: 'collaborative_edit', stages: ['business_refinement'] }],
    });
    await client.registerProjectRepository('project-1', {
      repository: repositoryLocator,
      mappingKey: 'payments',
      enabled: true,
    });
    await client.listProjectRepositories('project-1', { enabledOnly: true });

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'http://agentboard.test/v1/projects/project-1/runner-pairings',
      'http://agentboard.test/v1/runner-pairings/exchange',
      'http://agentboard.test/v1/projects/project-1/runners',
      'http://agentboard.test/v1/projects/project-1/runners/runner-1/heartbeat',
      'http://agentboard.test/v1/projects/project-1/repositories',
      'http://agentboard.test/v1/projects/project-1/repositories?enabledOnly=true',
    ]);
    expect(fetchMock.mock.calls[0]?.[1]).toEqual(expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ name: 'Customer runner' }),
    }));
    expect(fetchMock.mock.calls[1]?.[1]?.method).toBe('POST');
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toEqual({
        pairingCode: 'PAIR-123',
        runnerKey: 'runner-key-1',
        name: 'Customer runner',
        runnerVersion: '0.1.0',
        protocolVersion: '1',
        capabilities: [{ kind: 'collaborative_edit', stages: ['business_refinement'] }],
    });
  });

  it('uses fenced agent-job operations and validates claim context and responses', async () => {
    const job = agentJobBody();
    const lease = {
      ownerId: 'runner-1',
      fencingToken: 'fence-1',
      expiresAt: '2026-08-10T10:10:00.000Z',
    };
    const questionResult = {
      kind: 'question' as const,
      question: {
        prompt: 'Which users?',
        rationale: 'The sources disagree.',
        evidence: [],
      },
    };
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(jsonResponse(200, { job, lease, context: claimContextBody() }))
      .mockResolvedValueOnce(jsonResponse(200, { lease }))
      .mockResolvedValueOnce(jsonResponse(200, { status: 'succeeded', result: questionResult }))
      .mockResolvedValueOnce(jsonResponse(200, {
        status: 'failed',
        error: 'Agent process exited with code 1',
        retryable: true,
      }));
    const client = new AgentBoardApiClient('http://agentboard.test');

    await expect(client.claimAgentJob('project-1', { leaseDurationSeconds: 120 })).resolves.toBeNull();
    await client.claimAgentJob('project-1', { leaseDurationSeconds: 120 });
    await client.heartbeatAgentJob('project-1', 'job-1', { lease, extendBySeconds: 120 });
    await client.completeAgentJob('project-1', 'job-1', { lease, result: questionResult });
    await client.failAgentJob('project-1', 'job-1', {
      lease,
      error: 'Agent process exited with code 1',
      retryable: true,
    });

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'http://agentboard.test/v1/projects/project-1/agent-jobs/claim',
      'http://agentboard.test/v1/projects/project-1/agent-jobs/claim',
      'http://agentboard.test/v1/projects/project-1/agent-jobs/job-1/heartbeat',
      'http://agentboard.test/v1/projects/project-1/agent-jobs/job-1/complete',
      'http://agentboard.test/v1/projects/project-1/agent-jobs/job-1/fail',
    ]);
    expect(JSON.parse(String(fetchMock.mock.calls[3]?.[1]?.body))).toEqual({
      lease,
      result: questionResult,
    });
  });

  it('supports execution create/list/get and rejects unknown fields strictly', async () => {
    const execution = executionSessionBody();
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse(201, execution))
      .mockResolvedValueOnce(jsonResponse(200, [execution]))
      .mockResolvedValueOnce(jsonResponse(200, execution));
    const client = new AgentBoardApiClient('http://agentboard.test');

    await client.createExecutionSession('project-1', {
      stage: 'implementation',
      jiraIssue: jiraLocator,
      idempotencyKey: 'execution-create-1',
    });
    await client.listExecutionSessions('project-1');
    await client.getExecutionSession('project-1', 'execution-1');

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'http://agentboard.test/v1/projects/project-1/execution-sessions',
      'http://agentboard.test/v1/projects/project-1/execution-sessions',
      'http://agentboard.test/v1/projects/project-1/execution-sessions/execution-1',
    ]);
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      stage: 'implementation',
      jiraIssue: jiraLocator,
      idempotencyKey: 'execution-create-1',
    });

    const invalidFetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(201, { ...execution, unexpected: true }),
    );
    await expect(client.createExecutionSession('project-1', {
      stage: 'implementation',
      jiraIssue: jiraLocator,
      idempotencyKey: 'execution-create-2',
    })).rejects.toMatchObject({
      issues: expect.arrayContaining([expect.objectContaining({ path: [] })]),
    });
    expect(invalidFetch).toHaveBeenCalledTimes(1);
  });
});

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function collaborativeSessionBody() {
  return {
    id: 'session-1',
    projectId: 'project-1',
    stage: 'business_refinement' as const,
    status: 'queued' as const,
    jiraIssue,
    jiraRevision: revision,
    workspaceUrl: 'https://agentboard.test/ui/projects/project-1/collaborative-edits/session-1',
    activeJobId: null,
    openQuestionId: null,
    ...timestamps,
  };
}

function collaborativeWorkspaceBody() {
  return {
    ...collaborativeSessionBody(),
    currentIssue: {
      identity: jiraIssue,
      revision,
      fields: {
        summary: 'Improve payment retries',
        description: null,
        labels: ['payments'],
        customFields: {},
      },
    },
    conversation: [],
    evidence: [],
    proposal: null,
    failure: null,
  };
}

function runnerBody() {
  return {
    id: 'runner-1',
    projectId: 'project-1',
    runnerKey: 'runner-key-1',
    name: 'Customer runner',
    runnerVersion: '0.1.0',
    protocolVersion: '1',
    capabilities: [{ kind: 'collaborative_edit' as const, stages: ['business_refinement' as const] }],
    status: 'active' as const,
    lastSeenAt: '2026-08-10T10:05:00.000Z',
    ...timestamps,
  };
}

function repositoryMappingBody() {
  return {
    id: 'mapping-1',
    projectId: 'project-1',
    repository,
    mappingKey: 'payments',
    enabled: true,
    ...timestamps,
  };
}

function agentJobBody() {
  return {
    id: 'job-1',
    projectId: 'project-1',
    status: 'running' as const,
    payload: {
      primitive: 'collaborative_edit' as const,
      sessionId: 'session-1',
      stage: 'business_refinement' as const,
    },
    result: null,
    attempts: 1,
    ...timestamps,
  };
}

function claimContextBody() {
  return {
    jiraIssue: {
      identity: jiraIssue,
      revision,
      fields: {
        summary: 'Improve payment retries',
        description: null,
        labels: [],
        customFields: {},
      },
    },
    conversation: [],
    repositories: [{ repository, mappingKey: 'payments' }],
    confluenceInputs: [],
    evidence: [],
  };
}

function executionSessionBody() {
  return {
    id: 'execution-1',
    projectId: 'project-1',
    stage: 'implementation' as const,
    status: 'queued' as const,
    jiraIssue,
    jiraRevision: revision,
    activeJobId: null,
    ...timestamps,
  };
}
