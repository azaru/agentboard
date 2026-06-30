import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentBoardApiClient, AgentBoardApiError } from './client.js';

describe('AgentBoardApiClient task queue contract', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('lists project tasks through the project-first endpoint', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse(200, []));
    const client = new AgentBoardApiClient('http://agentboard.test', 'test-token');

    await client.listProjectTasks('api project', {
      state: 'ready',
      claimedBy: 'worker-1',
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'http://agentboard.test/v1/projects/api%20project/tasks?state=ready&claimed=worker-1',
      {
        method: 'GET',
        body: undefined,
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-token',
        },
      },
    );
  });

  it('claims the next project task with the project-first payload', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(200, {
        key: 'SOFT-1',
        projectId: 'project-1',
        title: 'Implement API',
        description: '',
        state: 'ready',
      }),
    );
    const client = new AgentBoardApiClient('http://agentboard.test');

    const task = await client.claimNextProjectTask('api-project', {
      state: 'ready',
      worker: 'worker-1',
      ttlSeconds: 600,
      source: 'attended-cli',
    });

    expect(task?.key).toBe('SOFT-1');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('http://agentboard.test/v1/projects/api-project/tasks/claim-next');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({
      state: 'ready',
      worker: 'worker-1',
      ttl_seconds: 600,
      source: 'attended-cli',
    });
  });

  it('claims the next project task with a metadata filter', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(200, {
        key: 'SOFT-2',
        projectId: 'project-1',
        title: 'Implement opted-in API',
        description: '',
        state: 'in-progress',
      }),
    );
    const client = new AgentBoardApiClient('http://agentboard.test');

    await client.claimNextProjectTask('api-project', {
      state: 'ready-to-develop',
      worker: 'worker-1',
      ttlSeconds: 600,
      source: 'daemon',
      metadataFilter: { automation: { autoImplement: true } },
    });

    const [, init] = fetchMock.mock.calls[0]!;
    expect(JSON.parse(String(init?.body))).toEqual({
      state: 'ready-to-develop',
      worker: 'worker-1',
      ttl_seconds: 600,
      source: 'daemon',
      metadata_filter: { automation: { autoImplement: true } },
    });
  });

  it('creates project tasks with metadata through the project-first endpoint', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(201, projectTaskBody('SOFT-1', 'ready', { repo: 'web' })),
    );
    const client = new AgentBoardApiClient('http://agentboard.test', 'test-token');

    const task = await client.createProjectTask('api project', {
      title: 'Implement web change',
      description: 'Route to frontend',
      metadata: { repo: 'web', components: ['frontend'] },
    });

    expect(task.metadata).toEqual({ repo: 'web' });
    expect(fetchMock).toHaveBeenCalledWith(
      'http://agentboard.test/v1/projects/api%20project/tasks',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          title: 'Implement web change',
          description: 'Route to frontend',
          metadata: { repo: 'web', components: ['frontend'] },
        }),
      }),
    );
  });

  it('gets project adoption through the project-first endpoint', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(200, {
        windowDays: 7,
        generatedAt: '2026-06-25T00:00:00.000Z',
        attendedWorkersActive: 1,
        attendedTasksClaimed: 2,
        attendedTasksCompleted: 1,
        attendedVerifyPassed: 1,
        attendedVerifyFailed: 0,
        attendedVerifyPassRate: 1,
        memoryDocuments: 3,
        acceptedDecisions: 1,
        memoryAccumulating: true,
      }),
    );
    const client = new AgentBoardApiClient('http://agentboard.test');

    const adoption = await client.getProjectAdoption('api project', { windowDays: 7 });

    expect(adoption.attendedWorkersActive).toBe(1);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://agentboard.test/v1/projects/api%20project/adoption?windowDays=7',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('gets project dashboard through the project-first endpoint', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(200, {
        projectId: 'project-1',
        generatedAt: '2026-06-25T00:00:00.000Z',
        metrics: { runsTotal: 1, usage: { runsReported: 1 } },
        taskStateCounts: [{ state: 'ready', count: 2 }],
        recentRuns: [],
        verifyFailures: [],
        outboxIssues: [],
        syncIssues: [],
      }),
    );
    const client = new AgentBoardApiClient('http://agentboard.test');

    const dashboard = await client.getProjectDashboard('api project', { windowDays: 14 });

    expect(dashboard.taskStateCounts[0]).toEqual({ state: 'ready', count: 2 });
    expect(fetchMock).toHaveBeenCalledWith(
      'http://agentboard.test/v1/projects/api%20project/dashboard?windowDays=14',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('gets project audit through the project-first endpoint', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(200, [{
        id: 'event-1',
        occurredAt: '2026-06-25T00:00:00.000Z',
        actor: 'alice',
        action: 'policy.blocked',
        target: { projectId: 'project-1', taskId: 'task-1', runId: null },
        result: 'blocked',
        payload: { reasons: ['missing_green_verify'] },
      }]),
    );
    const client = new AgentBoardApiClient('http://agentboard.test');

    const audit = await client.getProjectAudit('api project', {
      actor: 'alice',
      type: 'policy.blocked',
      limit: 10,
    });

    expect(audit[0]?.result).toBe('blocked');
    expect(fetchMock).toHaveBeenCalledWith(
      'http://agentboard.test/v1/projects/api%20project/audit?actor=alice&type=policy.blocked&limit=10',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('uses project-scoped endpoints for concrete task operations', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse(200, projectTaskBody('SOFT-1', 'review')))
      .mockResolvedValueOnce(jsonResponse(200, { docs: [] }))
      .mockResolvedValueOnce(jsonResponse(200, projectTaskBody('SOFT-1', 'review')))
      .mockResolvedValueOnce(jsonResponse(200, projectTaskBody('SOFT-1', 'done')))
      .mockResolvedValueOnce(jsonResponse(201, { duplicate: true }))
      .mockResolvedValueOnce(jsonResponse(201, {
        name: 'spec.md',
        version: 1,
        content: 'ship it',
      }))
      .mockResolvedValueOnce(jsonResponse(201, {
        id: 'run-1',
        taskId: 'task-1',
        workflow: 'clarify',
        status: 'pending',
        worker: null,
        workflowConfig: {},
        error: null,
        createdAt: '2026-06-22T00:00:00.000Z',
      }))
      .mockResolvedValueOnce(jsonResponse(200, {
        taskKey: 'SOFT-1',
        openThread: {
          threadId: 'task-1:clarify',
          status: 'open',
          workflow: 'clarify',
          agentProfileKey: 'business-clarifier',
          audience: 'business',
          question: 'Which billing region?',
          askedBy: 'worker-1',
          answeredBy: null,
          openedByRunId: 'run-1',
          closedByRunId: null,
          askedCommentId: 'comment-question',
          answeredCommentId: null,
          openedAt: '2026-06-29T10:00:00.000Z',
          answeredAt: null,
        },
        threads: [],
      }))
      .mockResolvedValueOnce(jsonResponse(201, {
        comment: {
          id: 'comment-answer',
          taskId: 'task-1',
          author: 'worker-1',
          body: 'Use EMEA.',
          externalId: null,
          createdAt: '2026-06-29T10:05:00.000Z',
        },
        projection: {
          taskKey: 'SOFT-1',
          openThread: null,
          threads: [],
        },
      }))
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }))
      .mockResolvedValueOnce(jsonResponse(200, projectTaskBody('SOFT-1', 'review', { repo: 'web' })))
      .mockResolvedValueOnce(jsonResponse(200, projectTaskBody('SOFT-1', 'review')));
    const client = new AgentBoardApiClient('http://agentboard.test');

    await client.getProjectTask('api project', 'SOFT-1');
    await client.getProjectTaskContext('api project', 'SOFT-1');
    await client.moveProjectTask('api project', 'SOFT-1', 'review');
    await client.completeProjectTask('api project', 'SOFT-1', { worker: 'worker-1' });
    await client.addProjectTaskComment('api project', 'SOFT-1', 'worker-1', 'Looks good');
    await client.attachProjectTaskContext('api project', 'SOFT-1', {
      name: 'spec.md',
      content: 'ship it',
      createdBy: 'worker-1',
    });
    await client.createProjectTaskRun('api project', 'SOFT-1', { workflow: 'clarify' });
    await client.getProjectTaskClarification('api project', 'SOFT-1');
    await client.answerProjectTaskClarification('api project', 'SOFT-1', 'task-1:clarify', 'Use EMEA.');
    await client.checkProjectTaskChecklistItem('api project', 'SOFT-1', 'qa');
    await client.updateProjectTaskMetadata('api project', 'SOFT-1', { repo: 'web' });
    await client.releaseProjectTask('api project', 'SOFT-1', 'worker-1');

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'http://agentboard.test/v1/projects/api%20project/tasks/SOFT-1',
      'http://agentboard.test/v1/projects/api%20project/tasks/SOFT-1/context',
      'http://agentboard.test/v1/projects/api%20project/tasks/SOFT-1/move',
      'http://agentboard.test/v1/projects/api%20project/tasks/SOFT-1/done',
      'http://agentboard.test/v1/projects/api%20project/tasks/SOFT-1/comments',
      'http://agentboard.test/v1/projects/api%20project/tasks/SOFT-1/context',
      'http://agentboard.test/v1/projects/api%20project/tasks/SOFT-1/runs',
      'http://agentboard.test/v1/projects/api%20project/tasks/SOFT-1/clarification',
      'http://agentboard.test/v1/projects/api%20project/tasks/SOFT-1/clarification/task-1%3Aclarify/answer',
      'http://agentboard.test/v1/projects/api%20project/tasks/SOFT-1/checklist/items',
      'http://agentboard.test/v1/projects/api%20project/tasks/SOFT-1/metadata',
      'http://agentboard.test/v1/projects/api%20project/tasks/SOFT-1/release',
    ]);
    expect(JSON.parse(String(fetchMock.mock.calls[2]![1]?.body))).toEqual({
      to: 'review',
    });
    expect(JSON.parse(String(fetchMock.mock.calls[4]![1]?.body))).toEqual({
      author: 'worker-1',
      body: 'Looks good',
    });
    expect(JSON.parse(String(fetchMock.mock.calls[8]![1]?.body))).toEqual({
      body: 'Use EMEA.',
    });
    expect(JSON.parse(String(fetchMock.mock.calls[9]![1]?.body))).toEqual({
      item: 'qa',
    });
    expect(fetchMock.mock.calls[10]?.[1]?.method).toBe('PATCH');
    expect(JSON.parse(String(fetchMock.mock.calls[10]![1]?.body))).toEqual({
      metadata: { repo: 'web' },
    });
  });

  it('records delivered run context through the run endpoint', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(200, {
        id: 'snapshot-1',
        projectId: 'project-1',
        runId: 'run-1',
        taskId: 'task-1',
        sourceKeys: [],
        evidence: [],
        documentation: [],
        metadata: {},
        renderedContext: '# Context\nExact payload',
        renderedContextHash: 'abc123',
        renderedContextBytes: 23,
        renderedContextTokensEstimate: 6,
        renderedContextRecordedAt: '2026-06-29T10:00:00.000Z',
        deliveredContextFiles: [
          {
            path: '.agentboard/context.md',
            content: '# Context\nExact payload',
            hash: 'def456',
            bytes: 23,
            tokensEstimate: 6,
          },
        ],
        createdAt: '2026-06-29T09:59:00.000Z',
      }),
    );
    const client = new AgentBoardApiClient('http://agentboard.test', 'test-token');

    const snapshot = await client.recordRunDeliveredContext('run-1', {
      worker: 'worker-1',
      renderedContext: '# Context\nExact payload',
      files: [{ path: '.agentboard/context.md', content: '# Context\nExact payload' }],
    });

    expect(snapshot.renderedContextHash).toBe('abc123');
    expect(snapshot.deliveredContextFiles).toEqual([
      {
        path: '.agentboard/context.md',
        content: '# Context\nExact payload',
        hash: 'def456',
        bytes: 23,
        tokensEstimate: 6,
      },
    ]);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://agentboard.test/v1/runs/run-1/delivered-context',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          worker: 'worker-1',
          renderedContext: '# Context\nExact payload',
          files: [{ path: '.agentboard/context.md', content: '# Context\nExact payload' }],
        }),
      }),
    );
  });

  it('reports attended task verification with project scope', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(200, { ok: true }),
    );
    const client = new AgentBoardApiClient('http://agentboard.test', 'test-token');

    await client.reportTaskVerification('api project', 'SOFT-1', {
      reportedBy: 'worker-1',
      branch: 'agentboard/SOFT-1-1234abcd',
      verification: {
        passed: false,
        command: 'pnpm test',
        exitCode: 1,
        timedOut: false,
        stdoutTail: '',
        stderrTail: 'fail',
      },
    });

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('http://agentboard.test/v1/projects/api%20project/tasks/SOFT-1/verification');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({
      verification: {
        passed: false,
        command: 'pnpm test',
        exitCode: 1,
        timedOut: false,
        stdoutTail: '',
        stderrTail: 'fail',
      },
      reportedBy: 'worker-1',
      branch: 'agentboard/SOFT-1-1234abcd',
    });
  });

  it('returns null when a project queue claim is empty', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(null, { status: 204 }),
    );
    const client = new AgentBoardApiClient('http://agentboard.test');

    await expect(client.claimNextProjectTask('api-project', {
      state: 'ready',
      worker: 'worker-1',
      ttlSeconds: 600,
    })).resolves.toBeNull();

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('http://agentboard.test/v1/projects/api-project/tasks/claim-next');
    expect(JSON.parse(String(init?.body))).toEqual({
      state: 'ready',
      worker: 'worker-1',
      ttl_seconds: 600,
    });
  });

  it('uses project setup and integration administration endpoints', async () => {
    const integration = {
      id: 'integration-1',
      projectId: 'project-1',
      provider: 'jira',
      name: 'jira',
      config: { projectKey: 'AB' },
      hasCredentials: true,
      enabled: true,
    };
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse(200, [{ key: 'software-team', name: 'Software Team', description: '', defaultConfig: { states: {} } }]))
      .mockResolvedValueOnce(jsonResponse(200, [{ provider: 'jira', displayName: 'Jira', kind: 'work_items', supportsProjectIntegration: true, capabilities: ['discover'] }]))
      .mockResolvedValueOnce(jsonResponse(200, []))
      .mockResolvedValueOnce(jsonResponse(201, { project: { id: 'project-1', slug: 'api', name: 'API', config: { states: {} } }, integrations: [] }))
      .mockResolvedValueOnce(jsonResponse(200, [integration]))
      .mockResolvedValueOnce(jsonResponse(200, { provider: 'jira', config: { projectKey: 'AB', statusMap: { Backlog: 'intake' } }, warnings: [] }))
      .mockResolvedValueOnce(jsonResponse(201, integration))
      .mockResolvedValueOnce(jsonResponse(200, { ...integration, enabled: false }))
      .mockResolvedValueOnce(jsonResponse(200, { ok: true, provider: 'jira' }));
    const client = new AgentBoardApiClient('http://agentboard.test', 'test-token');

    await client.listProjectTemplates();
    await client.listAdapterProviders();
    await client.listProjects();
    await client.createProject({ name: 'API', templateKey: 'software-team' });
    await client.listProjectIntegrations('api project');
    await client.discoverProjectIntegrationSettings('api project', {
      provider: 'jira',
      config: { projectKey: 'AB' },
      credentials: { apiToken: 'secret' },
    });
    await client.createProjectIntegration('api project', {
      provider: 'jira',
      config: { projectKey: 'AB' },
      credentials: { apiToken: 'secret' },
    });
    await client.updateProjectIntegration('api project', 'integration-1', { enabled: false });
    await client.syncProjectIntegration('api project', 'integration-1');

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'http://agentboard.test/v1/project-templates',
      'http://agentboard.test/v1/adapter-providers',
      'http://agentboard.test/v1/projects',
      'http://agentboard.test/v1/projects',
      'http://agentboard.test/v1/projects/api%20project/integrations',
      'http://agentboard.test/v1/projects/api%20project/integrations/discover',
      'http://agentboard.test/v1/projects/api%20project/integrations',
      'http://agentboard.test/v1/projects/api%20project/integrations/integration-1',
      'http://agentboard.test/v1/projects/api%20project/integrations/integration-1/sync',
    ]);
    expect(JSON.parse(String(fetchMock.mock.calls[5]![1]?.body))).toEqual({
      provider: 'jira',
      config: { projectKey: 'AB' },
      credentials: { apiToken: 'secret' },
    });
    expect(JSON.parse(String(fetchMock.mock.calls[7]![1]?.body))).toEqual({ enabled: false });
  });

  it('throws typed API errors from integration discovery failures', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(422, { error: { code: 'validation_failed', message: 'jira discovery requires projectKey' } }),
    );
    const client = new AgentBoardApiClient('http://agentboard.test');

    await expect(client.discoverProjectIntegrationSettings('api-project', {
      provider: 'jira',
      config: {},
    })).rejects.toMatchObject({
      status: 422,
      apiError: {
        code: 'validation_failed',
        message: 'jira discovery requires projectKey',
      },
    });
  });

  it('throws typed API errors from finish run failures', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(400, { error: { code: 'bad_request', message: 'verification must contain passed' } }),
    );
    const client = new AgentBoardApiClient('http://agentboard.test');

    await expect(client.finishRun('run-1', {
      worker: 'worker-1',
      status: 'succeeded',
      artifacts: [],
      comments: [],
    })).rejects.toMatchObject({
      status: 400,
      apiError: {
        code: 'bad_request',
        message: 'verification must contain passed',
      },
    });
  });

  it('throws typed API errors from error envelopes', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(404, { error: { code: 'not_found', message: 'Project not found' } }),
    );
    const client = new AgentBoardApiClient('http://agentboard.test');

    try {
      await client.getProject('missing');
      throw new Error('expected getProject to throw');
    } catch (err) {
      expect(err).toBeInstanceOf(AgentBoardApiError);
      expect((err as AgentBoardApiError).status).toBe(404);
      expect((err as AgentBoardApiError).apiError).toEqual({
        code: 'not_found',
        message: 'Project not found',
      });
    }
  });
});

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function taskBody(key: string, state: string, metadata: Record<string, unknown> = {}) {
  return {
    key,
    state,
    title: 'Implement API',
    description: '',
    metadata,
  };
}

function projectTaskBody(key: string, state: string, metadata: Record<string, unknown> = {}) {
  return {
    ...taskBody(key, state, metadata),
    projectId: 'project-1',
  };
}
