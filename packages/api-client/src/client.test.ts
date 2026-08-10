import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentBoardApiClient } from './client.js';

describe('AgentBoardApiClient project and integration resources', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('lists and creates project resources through the project contract', async () => {
    const project = projectBody();
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse(200, [project]))
      .mockResolvedValueOnce(jsonResponse(201, { project, integrations: [] }));
    const client = new AgentBoardApiClient('http://agentboard.test', 'admin-token');

    await expect(client.listProjects()).resolves.toEqual([project]);
    await expect(client.createProject({ name: 'Acme platform' })).resolves.toEqual({
      project,
      integrations: [],
    });

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'http://agentboard.test/v1/projects',
      'http://agentboard.test/v1/projects',
    ]);
    expect(fetchMock.mock.calls[1]?.[1]).toEqual(expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ name: 'Acme platform' }),
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer admin-token',
      },
    }));
  });

  it('lists, creates and updates project integrations without discovery/catalog methods', async () => {
    const integration = integrationBody();
    const updated = { ...integration, enabled: false };
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse(200, [integration]))
      .mockResolvedValueOnce(jsonResponse(201, integration))
      .mockResolvedValueOnce(jsonResponse(200, updated));
    const client = new AgentBoardApiClient('http://agentboard.test');

    await expect(client.listProjectIntegrations('project 1')).resolves.toEqual([integration]);
    await expect(client.createProjectIntegration('project 1', {
      provider: 'jira',
      name: 'Jira',
      config: { siteUrl: 'https://acme.atlassian.net', projectKey: 'APP' },
      credentials: { baseUrl: 'https://acme.atlassian.net', email: 'ops@example.test', apiToken: 'secret' },
    })).resolves.toEqual(integration);
    await expect(client.updateProjectIntegration('project 1', 'integration-1', {
      enabled: false,
    })).resolves.toEqual(updated);

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'http://agentboard.test/v1/projects/project%201/integrations',
      'http://agentboard.test/v1/projects/project%201/integrations',
      'http://agentboard.test/v1/projects/project%201/integrations/integration-1',
    ]);
    expect(fetchMock.mock.calls[2]?.[1]).toEqual(expect.objectContaining({
      method: 'PATCH',
      body: JSON.stringify({ enabled: false }),
    }));
  });

  it('maps API failures to typed errors', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse(403, {
      error: { code: 'forbidden', message: 'Admin access required' },
    }));
    const client = new AgentBoardApiClient('http://agentboard.test');

    await expect(client.listProjects()).rejects.toMatchObject({
      name: 'AgentBoardApiError',
      status: 403,
      apiError: { code: 'forbidden', message: 'Admin access required' },
    });
  });
});

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function projectBody() {
  return {
    id: 'project-1',
    organizationId: 'org-1',
    slug: 'acme-platform',
    name: 'Acme platform',
    templateKey: 'software-team',
    config: {
      name: 'acme-platform',
      initialState: 'ready',
      doneState: 'done',
      states: {},
    },
  };
}

function integrationBody() {
  return {
    id: 'integration-1',
    projectId: 'project-1',
    provider: 'jira',
    name: 'Jira',
    config: { siteUrl: 'https://acme.atlassian.net', projectKey: 'APP' },
    credentialsRef: null,
    hasCredentials: true,
    enabled: true,
  };
}
