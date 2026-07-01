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
      externalProvider: 'jira',
      includeDeleted: true,
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'http://agentboard.test/v1/projects/api%20project/tasks?state=ready&claimedBy=worker-1&externalProvider=jira&includeDeleted=true',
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
      jsonResponse(200, projectTaskBody('SOFT-1', 'ready')),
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
      ttlSeconds: 600,
      source: 'attended-cli',
    });
  });

  it('claims the next project task with a metadata filter', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(200, {
        ...projectTaskBody('SOFT-2', 'in-progress'),
        title: 'Implement opted-in API',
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
      ttlSeconds: 600,
      source: 'daemon',
      metadataFilter: { automation: { autoImplement: true } },
    });
  });

  it('creates project tasks with metadata through the project-first endpoint', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(201, projectTaskBody('SOFT-1', 'ready', {
        automation: {
          autoImplement: true,
          source: { provider: 'jira', kind: 'label', value: 'agentboard-auto-implement' },
        },
      })),
    );
    const client = new AgentBoardApiClient('http://agentboard.test', 'test-token');

    const task = await client.createProjectTask('api project', {
      title: 'Implement web change',
      description: 'Route to frontend',
      externalProvider: 'jira',
      externalId: 'WEB-42',
      metadata: {
        automation: {
          autoImplement: true,
          source: { provider: 'jira', kind: 'label', value: 'agentboard-auto-implement' },
        },
      },
    });

    expect(task.metadata).toEqual({
      automation: {
        autoImplement: true,
        source: { provider: 'jira', kind: 'label', value: 'agentboard-auto-implement' },
      },
    });
    expect(fetchMock).toHaveBeenCalledWith(
      'http://agentboard.test/v1/projects/api%20project/tasks',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          title: 'Implement web change',
          description: 'Route to frontend',
          externalProvider: 'jira',
          externalId: 'WEB-42',
          metadata: {
            automation: {
              autoImplement: true,
              source: { provider: 'jira', kind: 'label', value: 'agentboard-auto-implement' },
            },
          },
        }),
      }),
    );
  });

  it('gets project dashboard through the project-first endpoint', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(200, {
        projectId: 'project-1',
        generatedAt: '2026-06-25T00:00:00.000Z',
        metrics: {
          windowDays: 14,
          generatedAt: '2026-06-25T00:00:00.000Z',
          runsTotal: 1,
          runsReachedPr: 0,
          runToPrRate: null,
          prsTotal: 0,
          prsVerifiedGreen: null,
          verifyPassRate: null,
          reopens: 0,
          clarifyToPrMedianSeconds: null,
          waitingOnHumanAge: {
            openCount: 0,
            p50Seconds: null,
            p95Seconds: null,
          },
        },
        taskStateCounts: [{ state: 'ready', count: 2 }],
        openClarifications: [],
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
      .mockResolvedValueOnce(jsonResponse(200, { duplicate: true }))
      .mockResolvedValueOnce(jsonResponse(201, {
        name: 'spec.md',
        version: 1,
        content: 'ship it',
        createdBy: 'worker-1',
        createdAt: '2026-06-29T10:00:00.000Z',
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
      .mockResolvedValueOnce(jsonResponse(200, projectTaskBody('SOFT-1', 'review', {
        automation: {
          autoImplement: true,
          source: { provider: 'jira', kind: 'label', value: 'agentboard-auto-implement' },
        },
      })))
      .mockResolvedValueOnce(jsonResponse(200, projectTaskBody('SOFT-1', 'review')));
    const client = new AgentBoardApiClient('http://agentboard.test');

    await client.getProjectTask('api project', 'SOFT-1');
    await client.getProjectTaskContext('api project', 'SOFT-1');
    await client.moveProjectTask('api project', 'SOFT-1', 'review');
    await client.completeProjectTask('api project', 'SOFT-1');
    await client.addProjectTaskComment('api project', 'SOFT-1', 'worker-1', 'Looks good');
    await client.attachProjectTaskContext('api project', 'SOFT-1', {
      name: 'spec.md',
      content: 'ship it',
      createdBy: 'worker-1',
    });
    await client.createProjectTaskRun('api project', 'SOFT-1', {
      workflow: 'clarify',
      workflowConfig: { output_artifact: 'refined-spec.md' },
      agentProfile: 'business-clarifier',
    });
    await client.getProjectTaskClarification('api project', 'SOFT-1');
    await client.answerProjectTaskClarification('api project', 'SOFT-1', 'task-1:clarify', 'Use EMEA.');
    await client.checkProjectTaskChecklistItem('api project', 'SOFT-1', 'qa');
    await client.updateProjectTaskMetadata('api project', 'SOFT-1', {
      automation: {
        autoImplement: true,
        source: { provider: 'jira', kind: 'label', value: 'agentboard-auto-implement' },
      },
    });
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
    expect(JSON.parse(String(fetchMock.mock.calls[3]![1]?.body))).toEqual({});
    expect(JSON.parse(String(fetchMock.mock.calls[4]![1]?.body))).toEqual({
      author: 'worker-1',
      body: 'Looks good',
    });
    expect(JSON.parse(String(fetchMock.mock.calls[6]![1]?.body))).toEqual({
      workflow: 'clarify',
      workflowConfig: { output_artifact: 'refined-spec.md' },
      agentProfile: 'business-clarifier',
    });
    expect(JSON.parse(String(fetchMock.mock.calls[8]![1]?.body))).toEqual({
      body: 'Use EMEA.',
    });
    expect(JSON.parse(String(fetchMock.mock.calls[9]![1]?.body))).toEqual({
      item: 'qa',
    });
    expect(fetchMock.mock.calls[10]?.[1]?.method).toBe('PATCH');
    expect(JSON.parse(String(fetchMock.mock.calls[10]![1]?.body))).toEqual({
      metadata: {
        automation: {
          autoImplement: true,
          source: { provider: 'jira', kind: 'label', value: 'agentboard-auto-implement' },
        },
      },
    });
  });

  it('rejects invalid task response shapes', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(200, [{
        ...projectTaskBody('SOFT-1', 'ready'),
        projectId: 42,
      }]),
    );
    const client = new AgentBoardApiClient('http://agentboard.test');

    await expect(client.listProjectTasks('api project')).rejects.toMatchObject({
      issues: expect.arrayContaining([
        expect.objectContaining({
          path: [0, 'projectId'],
        }),
      ]),
    });
  });

  it('rejects invalid clarification response shapes', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(200, {
        taskKey: 'SOFT-1',
        openThread: null,
        threads: [{
          threadId: 'task-1:clarify',
          status: 'waiting',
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
        }],
      }),
    );
    const client = new AgentBoardApiClient('http://agentboard.test');

    await expect(client.getProjectTaskClarification('api project', 'SOFT-1')).rejects.toMatchObject({
      issues: expect.arrayContaining([
        expect.objectContaining({
          path: ['threads', 0, 'status'],
        }),
      ]),
    });
  });

  it('rejects invalid task-created run response shapes', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(201, {
        id: 'run-1',
        taskId: 'task-1',
        workflow: 'clarify',
        status: 'queued',
        worker: null,
        workflowConfig: {},
        error: null,
        createdAt: '2026-06-22T00:00:00.000Z',
      }),
    );
    const client = new AgentBoardApiClient('http://agentboard.test');

    await expect(client.createProjectTaskRun('api project', 'SOFT-1', {
      workflow: 'clarify',
      workflowConfig: { output_artifact: 'refined-spec.md' },
      agentProfile: 'business-clarifier',
    })).rejects.toMatchObject({
      issues: expect.arrayContaining([
        expect.objectContaining({
          path: ['status'],
        }),
      ]),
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

  it('rejects invalid pending-run list payloads with schema issues', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(200, [{
        ...pendingRunBody(),
        task: {
          key: 'SOFT-1',
          projectId: 42,
        },
      }]),
    );
    const client = new AgentBoardApiClient('http://agentboard.test');

    await expect(client.listPendingRuns()).rejects.toMatchObject({
      issues: expect.arrayContaining([
        expect.objectContaining({
          path: [0, 'task', 'projectId'],
        }),
      ]),
    });
  });

  it('rejects invalid work-item payloads with schema issues', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(200, {
        ...workItemBody(),
        task: {
          ...workItemBody().task,
          projectId: 42,
        },
      }),
    );
    const client = new AgentBoardApiClient('http://agentboard.test');

    await expect(client.getWorkItem('run-1')).rejects.toMatchObject({
      issues: expect.arrayContaining([
        expect.objectContaining({
          path: ['task', 'projectId'],
        }),
      ]),
    });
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
      ttlSeconds: 600,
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
      .mockResolvedValueOnce(jsonResponse(200, { provider: 'jira', resource: 'projects', options: [{ value: 'AB', label: 'AB' }] }))
      .mockResolvedValueOnce(jsonResponse(200, { provider: 'jira', config: { projectKey: 'AB', statusMap: { Backlog: 'intake' } }, warnings: [] }))
      .mockResolvedValueOnce(jsonResponse(201, integration))
      .mockResolvedValueOnce(jsonResponse(200, { ...integration, enabled: false }));
    const client = new AgentBoardApiClient('http://agentboard.test', 'test-token');

    await client.listProjectTemplates();
    await client.listAdapterProviders();
    await client.listProjects();
    await client.createProject({ name: 'API', templateKey: 'software-team' });
    await client.listProjectIntegrations('api project');
    await client.listProjectIntegrationCatalog('api project', {
      provider: 'jira',
      resource: 'projects',
      credentials: { apiToken: 'secret' },
    });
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

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'http://agentboard.test/v1/project-templates',
      'http://agentboard.test/v1/adapter-providers',
      'http://agentboard.test/v1/projects',
      'http://agentboard.test/v1/projects',
      'http://agentboard.test/v1/projects/api%20project/integrations',
      'http://agentboard.test/v1/projects/api%20project/integrations/catalog',
      'http://agentboard.test/v1/projects/api%20project/integrations/discover',
      'http://agentboard.test/v1/projects/api%20project/integrations',
      'http://agentboard.test/v1/projects/api%20project/integrations/integration-1',
    ]);
    expect(JSON.parse(String(fetchMock.mock.calls[5]![1]?.body))).toEqual({
      provider: 'jira',
      resource: 'projects',
      credentials: { apiToken: 'secret' },
    });
    expect(JSON.parse(String(fetchMock.mock.calls[6]![1]?.body))).toEqual({
      provider: 'jira',
      config: { projectKey: 'AB' },
      credentials: { apiToken: 'secret' },
    });
    expect(JSON.parse(String(fetchMock.mock.calls[8]![1]?.body))).toEqual({ enabled: false });
  });

  it('uses project agent profile administration endpoints with canonical payloads', async () => {
    const profile = agentProfileBody();
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse(200, [profile]))
      .mockResolvedValueOnce(jsonResponse(201, {
        ...profile,
        id: 'profile-2',
        key: 'reviewer',
        name: 'Reviewer',
        capability: 'review',
        capabilities: ['review', 'test'],
      }))
      .mockResolvedValueOnce(jsonResponse(200, {
        ...profile,
        name: 'Implementation Agent',
        enabled: false,
      }));
    const client = new AgentBoardApiClient('http://agentboard.test', 'test-token');

    await client.listProjectAgentProfiles('api project');
    await client.createProjectAgentProfile('api project', {
      key: 'reviewer',
      name: 'Reviewer',
      capability: 'review',
      capabilities: ['review', 'test'],
      executorKey: 'codex',
      executorConfig: { command: 'codex exec' },
      promptTemplate: 'Review the change.',
      modelConfig: { contextBudgetTokens: 12000 },
      enabled: true,
    });
    await client.updateProjectAgentProfile('api project', 'profile-1', {
      name: 'Implementation Agent',
      enabled: false,
      modelConfig: { contextBudgetTokens: 16000 },
    });

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'http://agentboard.test/v1/projects/api%20project/agent-profiles',
      'http://agentboard.test/v1/projects/api%20project/agent-profiles',
      'http://agentboard.test/v1/projects/api%20project/agent-profiles/profile-1',
    ]);
    expect(fetchMock.mock.calls.map(([, init]) => init?.method)).toEqual(['GET', 'POST', 'PATCH']);
    expect(JSON.parse(String(fetchMock.mock.calls[1]![1]?.body))).toEqual({
      key: 'reviewer',
      name: 'Reviewer',
      capability: 'review',
      capabilities: ['review', 'test'],
      executorKey: 'codex',
      executorConfig: { command: 'codex exec' },
      promptTemplate: 'Review the change.',
      modelConfig: { contextBudgetTokens: 12000 },
      enabled: true,
    });
    expect(JSON.parse(String(fetchMock.mock.calls[2]![1]?.body))).toEqual({
      name: 'Implementation Agent',
      enabled: false,
      modelConfig: { contextBudgetTokens: 16000 },
    });
  });

  it('rejects invalid project setup response shapes', async () => {
    const client = new AgentBoardApiClient('http://agentboard.test');

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(200, [{ key: 'software-team', name: 'Software Team', defaultConfig: { states: {} } }]),
    );
    await expect(client.listProjectTemplates()).rejects.toMatchObject({
      issues: expect.arrayContaining([
        expect.objectContaining({
          path: [0, 'description'],
        }),
      ]),
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(200, [{ provider: 'jira', kind: 'work_items', supportsProjectIntegration: true, capabilities: ['discover'] }]),
    );
    await expect(client.listAdapterProviders()).rejects.toMatchObject({
      issues: expect.arrayContaining([
        expect.objectContaining({
          path: [0, 'displayName'],
        }),
      ]),
    });
  });

  it('rejects invalid project list response shapes', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(200, [{ id: 'project-1', slug: 'api', name: 'API' }]),
    );
    const client = new AgentBoardApiClient('http://agentboard.test');

    await expect(client.listProjects()).rejects.toMatchObject({
      issues: expect.arrayContaining([
        expect.objectContaining({
          path: [0, 'config'],
        }),
      ]),
    });
  });

  it('rejects invalid create/get project response shapes', async () => {
    const client = new AgentBoardApiClient('http://agentboard.test');

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(201, {
        project: { id: 'project-1', slug: 'api', name: 'API', config: { states: {} } },
        integrations: {},
      }),
    );
    await expect(client.createProject({ name: 'API', templateKey: 'software-team' })).rejects.toMatchObject({
      issues: expect.arrayContaining([
        expect.objectContaining({
          path: ['integrations'],
        }),
      ]),
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(200, { id: 'project-1', slug: 'api', name: 'API', config: [] }),
    );
    await expect(client.getProject('api')).rejects.toMatchObject({
      issues: expect.arrayContaining([
        expect.objectContaining({
          path: ['config'],
        }),
      ]),
    });
  });

  it('rejects invalid dashboard response shapes', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(200, {
        projectId: 'project-1',
        generatedAt: '2026-06-25T00:00:00.000Z',
        metrics: { runsTotal: 1 },
        taskStateCounts: [{ state: 'ready', count: 2 }],
        openClarifications: [],
        recentRuns: [],
        verifyFailures: [],
        outboxIssues: [],
        syncIssues: [],
      }),
    );
    const client = new AgentBoardApiClient('http://agentboard.test');

    await expect(client.getProjectDashboard('api project', { windowDays: 14 })).rejects.toMatchObject({
      issues: expect.arrayContaining([
        expect.objectContaining({
          path: ['metrics', 'windowDays'],
        }),
      ]),
    });
  });

  it('rejects invalid audit response shapes', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(200, [{
        id: 'event-1',
        occurredAt: '2026-06-25T00:00:00.000Z',
        actor: 'alice',
        action: 'policy.blocked',
        target: { projectId: 'project-1', taskId: 'task-1' },
        result: 'blocked',
        payload: { reasons: ['missing_green_verify'] },
      }]),
    );
    const client = new AgentBoardApiClient('http://agentboard.test');

    await expect(client.getProjectAudit('api project')).rejects.toMatchObject({
      issues: expect.arrayContaining([
        expect.objectContaining({
          path: [0, 'target', 'runId'],
        }),
      ]),
    });
  });

  it('rejects invalid agent profile response shapes', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(200, [{
        ...agentProfileBody(),
        executorKey: 42,
      }]),
    );
    const client = new AgentBoardApiClient('http://agentboard.test');

    await expect(client.listProjectAgentProfiles('api project')).rejects.toMatchObject({
      issues: expect.arrayContaining([
        expect.objectContaining({
          path: [0, 'executorKey'],
        }),
      ]),
    });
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

  it('rejects invalid list integration response shapes', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(200, [{
        id: 'integration-1',
        projectId: 'project-1',
        provider: 'jira',
        config: { projectKey: 'AB' },
        hasCredentials: true,
        enabled: true,
      }]),
    );
    const client = new AgentBoardApiClient('http://agentboard.test');

    await expect(client.listProjectIntegrations('api project')).rejects.toMatchObject({
      issues: expect.arrayContaining([
        expect.objectContaining({
          path: [0, 'name'],
        }),
      ]),
    });
  });

  it('rejects invalid create integration response shapes', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(201, {
        id: 'integration-1',
        projectId: 'project-1',
        provider: 'jira',
        name: 'jira',
        config: [],
        hasCredentials: true,
        enabled: true,
      }),
    );
    const client = new AgentBoardApiClient('http://agentboard.test');

    await expect(client.createProjectIntegration('api project', {
      provider: 'jira',
      config: { projectKey: 'AB' },
      credentials: { apiToken: 'secret' },
    })).rejects.toMatchObject({
      issues: expect.arrayContaining([
        expect.objectContaining({
          path: ['config'],
        }),
      ]),
    });
  });

  it('rejects invalid update integration response shapes', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(200, {
        id: 'integration-1',
        projectId: 'project-1',
        provider: 'jira',
        name: 'jira',
        config: { projectKey: 'AB' },
        hasCredentials: true,
        enabled: 'false',
      }),
    );
    const client = new AgentBoardApiClient('http://agentboard.test');

    await expect(client.updateProjectIntegration('api project', 'integration-1', {
      enabled: false,
    })).rejects.toMatchObject({
      issues: expect.arrayContaining([
        expect.objectContaining({
          path: ['enabled'],
        }),
      ]),
    });
  });

  it('rejects invalid integration discovery response shapes', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(200, {
        provider: 'jira',
        config: { projectKey: 'AB' },
        warnings: [123],
      }),
    );
    const client = new AgentBoardApiClient('http://agentboard.test');

    await expect(client.discoverProjectIntegrationSettings('api project', {
      provider: 'jira',
      config: { projectKey: 'AB' },
      credentials: { apiToken: 'secret' },
    })).rejects.toMatchObject({
      issues: expect.arrayContaining([
        expect.objectContaining({
          path: ['warnings', 0],
        }),
      ]),
    });
  });

  it('rejects invalid integration catalog response shapes', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(200, {
        provider: 'jira',
        resource: 'projects',
        options: [{
          value: 'AB',
          detail: 'AgentBoard',
        }],
      }),
    );
    const client = new AgentBoardApiClient('http://agentboard.test');

    await expect(client.listProjectIntegrationCatalog('api project', {
      provider: 'jira',
      resource: 'projects',
      credentials: { apiToken: 'secret' },
    })).rejects.toMatchObject({
      issues: expect.arrayContaining([
        expect.objectContaining({
          path: ['options', 0, 'label'],
        }),
      ]),
    });
  });

  it('lists memory sync issues with canonical camelCase query filters', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse(200, []));
    const client = new AgentBoardApiClient('http://agentboard.test');

    await client.listProjectMemorySyncIssues('api project', {
      includeResolved: true,
      limit: 20,
    });

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      'http://agentboard.test/v1/projects/api%20project/memory/sync-issues?includeResolved=true&limit=20',
    );
  });

  it('lists and retries project outbox issues with canonical payloads', async () => {
    const issue = outboxIssueBody();
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse(200, [issue]))
      .mockResolvedValueOnce(jsonResponse(200, {
        ...issue,
        attempts: 0,
        updatedAt: '2026-06-30T10:10:00.000Z',
      }));
    const client = new AgentBoardApiClient('http://agentboard.test', 'test-token');

    await client.listProjectOutboxIssues('api project', { limit: 20 });
    await client.retryProjectOutboxIssue('api project', 'job-1', { kind: 'documentation_publish' });

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'http://agentboard.test/v1/projects/api%20project/outbox-issues?limit=20',
      'http://agentboard.test/v1/projects/api%20project/outbox-issues/job-1/retry',
    ]);
    expect(fetchMock.mock.calls.map(([, init]) => init?.method)).toEqual(['GET', 'POST']);
    expect(JSON.parse(String(fetchMock.mock.calls[1]![1]?.body))).toEqual({
      kind: 'documentation_publish',
    });
  });

  it('rejects invalid documentation search response shapes', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(200, [{
        ...documentationSearchResultBody(),
        score: '0.98',
      }]),
    );
    const client = new AgentBoardApiClient('http://agentboard.test');

    await expect(client.searchProjectDocumentation('api project', { query: 'billing' })).rejects.toMatchObject({
      issues: expect.arrayContaining([
        expect.objectContaining({
          path: [0, 'score'],
        }),
      ]),
    });
  });

  it('rejects invalid documentation detail response shapes', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(200, {
        ...documentationDocumentBody(),
        labels: ['architecture', 42],
      }),
    );
    const client = new AgentBoardApiClient('http://agentboard.test');

    await expect(client.getProjectDocumentation('api project', 'doc-1')).rejects.toMatchObject({
      issues: expect.arrayContaining([
        expect.objectContaining({
          path: ['labels', 1],
        }),
      ]),
    });
  });

  it('rejects invalid design decision list response shapes', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(200, [{
        ...designDecisionBody(),
        areaKeys: ['runner', 7],
      }]),
    );
    const client = new AgentBoardApiClient('http://agentboard.test');

    await expect(client.listProjectDesignDecisions('api project')).rejects.toMatchObject({
      issues: expect.arrayContaining([
        expect.objectContaining({
          path: [0, 'areaKeys', 1],
        }),
      ]),
    });
  });

  it('rejects invalid design decision detail response shapes', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(200, {
        ...designDecisionBody(),
        status: 'done',
      }),
    );
    const client = new AgentBoardApiClient('http://agentboard.test');

    await expect(client.getProjectDesignDecision('api project', 'adr-worker-context')).rejects.toMatchObject({
      issues: expect.arrayContaining([
        expect.objectContaining({
          path: ['status'],
        }),
      ]),
    });
  });

  it('rejects invalid design decision create response shapes', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(201, {
        ...designDecisionBody(),
        createdAt: 42,
      }),
    );
    const client = new AgentBoardApiClient('http://agentboard.test');

    await expect(client.createProjectDesignDecision('api project', {
      key: 'adr-worker-context',
      title: 'Runner delivers exact context',
      decisionType: 'architecture',
    })).rejects.toMatchObject({
      issues: expect.arrayContaining([
        expect.objectContaining({
          path: ['createdAt'],
        }),
      ]),
    });
  });

  it('rejects invalid design decision publish response shapes', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(200, {
        ...designDecisionBody(),
        sourceLinks: [false],
      }),
    );
    const client = new AgentBoardApiClient('http://agentboard.test');

    await expect(client.publishProjectDesignDecision('api project', 'adr-worker-context')).rejects.toMatchObject({
      issues: expect.arrayContaining([
        expect.objectContaining({
          path: ['sourceLinks', 0],
        }),
      ]),
    });
  });

  it('rejects invalid memory sync issue response shapes', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(200, [{
        ...memorySyncIssueBody(),
        severity: 'fatal',
      }]),
    );
    const client = new AgentBoardApiClient('http://agentboard.test');

    await expect(client.listProjectMemorySyncIssues('api project')).rejects.toMatchObject({
      issues: expect.arrayContaining([
        expect.objectContaining({
          path: [0, 'severity'],
        }),
      ]),
    });
  });

  it('rejects invalid outbox issue response shapes', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(200, [{
        ...outboxIssueBody(),
        attempts: -1,
      }]),
    );
    const client = new AgentBoardApiClient('http://agentboard.test');

    await expect(client.listProjectOutboxIssues('api project')).rejects.toMatchObject({
      issues: expect.arrayContaining([
        expect.objectContaining({
          path: [0, 'attempts'],
        }),
      ]),
    });
  });

  it('rejects invalid run evidence list response shapes', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(200, [{
        id: 'evidence-1',
        projectId: 'project-1',
        runId: 'run-1',
        taskId: 'task-1',
        sourceKeys: [],
        evidenceCount: '1',
        documentationCount: 0,
        metadata: {},
        renderedContextHash: null,
        renderedContextBytes: null,
        renderedContextTokensEstimate: null,
        renderedContextRecordedAt: null,
        createdAt: '2026-06-30T09:05:00.000Z',
      }]),
    );
    const client = new AgentBoardApiClient('http://agentboard.test');

    await expect(client.listProjectRunEvidence('api project')).rejects.toMatchObject({
      issues: expect.arrayContaining([
        expect.objectContaining({
          path: [0, 'evidenceCount'],
        }),
      ]),
    });
  });

  it('rejects invalid run evidence snapshot response shapes', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(200, {
        id: 'evidence-1',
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
            tokensEstimate: '6',
          },
        ],
        createdAt: '2026-06-29T09:59:00.000Z',
      }),
    );
    const client = new AgentBoardApiClient('http://agentboard.test');

    await expect(client.getProjectRunEvidence('api project', 'run-1')).rejects.toMatchObject({
      issues: expect.arrayContaining([
        expect.objectContaining({
          path: ['deliveredContextFiles', 0, 'tokensEstimate'],
        }),
      ]),
    });
  });

  it('rejects invalid delivered-context response shapes', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(200, {
        id: 'evidence-1',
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
        deliveredContextFiles: [],
        createdAt: 42,
      }),
    );
    const client = new AgentBoardApiClient('http://agentboard.test');

    await expect(client.recordRunDeliveredContext('run-1', {
      worker: 'worker-1',
      renderedContext: '# Context\nExact payload',
      files: [{ path: '.agentboard/context.md', content: '# Context\nExact payload' }],
    })).rejects.toMatchObject({
      issues: expect.arrayContaining([
        expect.objectContaining({
          path: ['createdAt'],
        }),
      ]),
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
    id: `task-${key}`,
    key,
    projectId: 'project-1',
    state,
    title: 'Implement API',
    description: '',
    metadata,
    externalProvider: null,
    externalId: null,
    externalDeletedAt: null,
    claimedBy: null,
    leaseExpiresAt: null,
    createdAt: '2026-06-22T00:00:00.000Z',
    updatedAt: '2026-06-22T00:00:00.000Z',
  };
}

function projectTaskBody(key: string, state: string, metadata: Record<string, unknown> = {}) {
  return taskBody(key, state, metadata);
}

function pendingRunBody(runId = 'run-1') {
  return {
    id: runId,
    taskId: 'task-1',
    task: { key: 'SOFT-1', projectId: 'project-1' },
    workflow: 'implement',
    dedupKey: null,
    status: 'pending',
    worker: null,
    workflowConfig: { repo: 'api' },
    agentProfileId: 'profile-1',
    agentProfileSnapshot: { key: 'default-implementer' },
    output: {},
    error: null,
    startedAt: null,
    finishedAt: null,
    createdAt: '2026-06-30T10:00:00.000Z',
  };
}

function workItemBody() {
  return {
    run: {
      id: 'run-1',
      taskId: 'task-1',
      workflow: 'clarify',
      status: 'pending',
      worker: null,
      workflowConfig: { context_sources: ['project.docs'] },
      agentProfileSnapshot: { key: 'business-clarifier' },
      output: {},
      error: null,
      startedAt: null,
      finishedAt: null,
      createdAt: '2026-06-30T11:00:00.000Z',
    },
    task: {
      id: 'task-1',
      projectId: 'project-1',
      key: 'SOFT-1',
      title: 'Clarify billing',
      description: 'Need regional billing rules',
      state: 'clarify-business',
      metadata: {},
      externalProvider: 'jira',
      externalId: 'AB-1',
      externalDeletedAt: null,
      claimedBy: null,
      leaseExpiresAt: null,
      createdAt: '2026-06-30T10:00:00.000Z',
      updatedAt: '2026-06-30T10:30:00.000Z',
      context: [],
      runs: [],
    },
    workflowConfig: { output_artifact: 'refined-spec.md' },
    agentProfileSnapshot: { key: 'business-clarifier' },
    contextDocs: [
      {
        name: 'existing-notes.md',
        version: 1,
        content: 'Existing task context',
        createdBy: 'worker-1',
        createdAt: '2026-06-30T10:15:00.000Z',
      },
    ],
    contextEvidence: [
      {
        sourceKey: 'project.docs',
        provider: 'agentboard-context',
        kind: 'documentation',
        title: 'Billing guide',
        content: 'Use EMEA tax rules.',
        score: 0.98,
      },
    ],
    documentation: [
      {
        id: 'page-1',
        title: 'Billing guide',
        url: 'https://example.atlassian.net/wiki/spaces/ENG/pages/1',
        spaceKey: 'ENG',
        score: 0.98,
        content: 'Use EMEA tax rules.',
      },
    ],
    comments: [
      {
        id: 'comment-1',
        taskId: 'task-1',
        author: 'requester',
        body: 'Need this for EMEA first.',
        externalId: null,
        createdAt: '2026-06-30T10:20:00.000Z',
      },
    ],
    conversation: [
      {
        id: 'comment-1',
        taskId: 'task-1',
        author: 'requester',
        body: 'Need this for EMEA first.',
        externalId: null,
        createdAt: '2026-06-30T10:20:00.000Z',
      },
    ],
    previousRuns: [
      {
        ...pendingRunBody('run-previous'),
        taskId: 'task-1',
      },
    ],
  };
}

function documentationSearchResultBody() {
  return {
    id: 'doc-1',
    title: 'Billing guide',
    url: 'https://example.atlassian.net/wiki/spaces/ENG/pages/1',
    spaceKey: 'ENG',
    score: 0.98,
    content: 'Use EMEA tax rules.',
  };
}

function agentProfileBody() {
  return {
    id: 'profile-1',
    projectId: 'project-1',
    key: 'implementer',
    name: 'Implementer',
    capability: 'implement',
    capabilities: ['implement', 'bugfix'],
    executorKey: 'codex',
    executorConfig: { command: 'codex exec' },
    promptTemplate: 'Implement the task.',
    modelConfig: { contextBudgetTokens: 12000 },
    enabled: true,
    createdAt: '2026-06-30T08:00:00.000Z',
    updatedAt: '2026-06-30T08:05:00.000Z',
  };
}

function documentationDocumentBody() {
  return {
    id: 'doc-1',
    projectId: 'project-1',
    integrationId: 'integration-1',
    externalId: '12345',
    spaceKey: 'ENG',
    title: 'Billing guide',
    url: 'https://example.atlassian.net/wiki/spaces/ENG/pages/1',
    labels: ['architecture', 'billing'],
    versionNumber: 7,
    sourceUpdatedAt: '2026-06-30T10:00:00.000Z',
    bodyStorage: '<p>Use EMEA tax rules.</p>',
    bodyMarkdown: '# Billing guide',
    metadata: { author: 'agentboard' },
    deletedAt: null,
    publishKey: null,
    createdAt: '2026-06-29T08:30:00.000Z',
    updatedAt: '2026-06-30T10:05:00.000Z',
  };
}

function designDecisionBody() {
  return {
    id: 'decision-1',
    projectId: 'project-1',
    integrationId: null,
    externalId: 'adr-001',
    key: 'adr-worker-context',
    title: 'Runner delivers exact context',
    status: 'accepted',
    decisionType: 'architecture',
    areaKeys: ['runner', 'audit'],
    context: 'Delivered context must be auditable.',
    decision: 'Persist the exact rendered context payload.',
    consequences: 'Runs now fail if delivered context cannot be registered.',
    constraints: 'Control plane stores only the runner-owned context.',
    supersedesKey: null,
    sourceLinks: ['https://example.test/adr/worker-context'],
    confluencePublishKey: null,
    sourceUrl: 'https://example.test/adr/worker-context',
    sourceVersionNumber: 3,
    sourceUpdatedAt: '2026-06-30T08:00:00.000Z',
    lastSyncedAt: '2026-06-30T08:05:00.000Z',
    contentHash: 'sha256:abc123',
    deletedAt: null,
    decidedAt: '2026-06-29T10:00:00.000Z',
    lastVerifiedAt: null,
    createdBy: 'test-admin',
    updatedBy: 'test-admin',
    createdAt: '2026-06-29T09:00:00.000Z',
    updatedAt: '2026-06-30T08:05:00.000Z',
  };
}

function memorySyncIssueBody() {
  return {
    id: 'issue-1',
    projectId: 'project-1',
    integrationId: 'integration-1',
    externalId: '12345',
    sourceType: 'documentation',
    severity: 'warning',
    message: 'Label missing from source document.',
    details: {
      label: 'runbook',
    },
    lastSeenAt: '2026-06-30T10:00:00.000Z',
    resolvedAt: null,
    createdAt: '2026-06-30T09:00:00.000Z',
    updatedAt: '2026-06-30T10:00:00.000Z',
  };
}

function outboxIssueBody() {
  return {
    id: 'job-1',
    kind: 'documentation_publish',
    projectId: 'project-1',
    provider: 'confluence',
    integrationId: 'integration-1',
    taskId: null,
    attempts: 3,
    lastError: 'publish boom',
    createdAt: '2026-06-30T09:00:00.000Z',
    updatedAt: '2026-06-30T10:00:00.000Z',
  };
}
