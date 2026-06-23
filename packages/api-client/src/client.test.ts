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
    });

    expect(task?.key).toBe('SOFT-1');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('http://agentboard.test/v1/projects/api-project/tasks/claim-next');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({
      state: 'ready',
      worker: 'worker-1',
      ttl_seconds: 600,
    });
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
      .mockResolvedValueOnce(jsonResponse(200, projectTaskBody('SOFT-1', 'review')));
    const client = new AgentBoardApiClient('http://agentboard.test');

    await client.getProjectTask('api project', 'SOFT-1');
    await client.getProjectTaskContext('api project', 'SOFT-1');
    await client.moveProjectTask('api project', 'SOFT-1', 'review', 'worker-1');
    await client.completeProjectTask('api project', 'SOFT-1', { worker: 'worker-1' });
    await client.addProjectTaskComment('api project', 'SOFT-1', 'worker-1', 'Looks good');
    await client.attachProjectTaskContext('api project', 'SOFT-1', {
      name: 'spec.md',
      content: 'ship it',
      createdBy: 'worker-1',
    });
    await client.createProjectTaskRun('api project', 'SOFT-1', { workflow: 'clarify' });
    await client.releaseProjectTask('api project', 'SOFT-1', 'worker-1');

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'http://agentboard.test/v1/projects/api%20project/tasks/SOFT-1',
      'http://agentboard.test/v1/projects/api%20project/tasks/SOFT-1/context',
      'http://agentboard.test/v1/projects/api%20project/tasks/SOFT-1/move',
      'http://agentboard.test/v1/projects/api%20project/tasks/SOFT-1/done',
      'http://agentboard.test/v1/projects/api%20project/tasks/SOFT-1/comments',
      'http://agentboard.test/v1/projects/api%20project/tasks/SOFT-1/context',
      'http://agentboard.test/v1/projects/api%20project/tasks/SOFT-1/runs',
      'http://agentboard.test/v1/projects/api%20project/tasks/SOFT-1/release',
    ]);
    expect(JSON.parse(String(fetchMock.mock.calls[2]![1]?.body))).toEqual({
      to: 'review',
      actor: 'worker-1',
    });
    expect(JSON.parse(String(fetchMock.mock.calls[4]![1]?.body))).toEqual({
      author: 'worker-1',
      body: 'Looks good',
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

function taskBody(key: string, state: string) {
  return {
    key,
    state,
    title: 'Implement API',
    description: '',
  };
}

function projectTaskBody(key: string, state: string) {
  return {
    ...taskBody(key, state),
    projectId: 'project-1',
  };
}
