import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import type {
  ProjectIntegration as CoreProjectIntegration,
  ProjectIntegrationCatalogResult as CoreProjectIntegrationCatalogResult,
  ProjectIntegrationDiscoveryResult as CoreProjectIntegrationDiscoveryResult,
} from '@agentboard/core';
import type { AuthInfo } from '../auth.js';

const listProjectIntegrationSettingsMock = vi.fn();
const createProjectIntegrationSettingsMock = vi.fn();
const discoverProjectIntegrationSettingsMock = vi.fn();
const listProjectIntegrationCatalogMock = vi.fn();
const updateProjectIntegrationSettingsMock = vi.fn();
const getAdapterMock = vi.fn();

vi.mock('@agentboard/core', async () => {
  const actual = await vi.importActual<typeof import('@agentboard/core')>('@agentboard/core');
  return {
    ...actual,
    createProjectIntegrationSettings: createProjectIntegrationSettingsMock,
    discoverProjectIntegrationSettings: discoverProjectIntegrationSettingsMock,
    listProjectIntegrationCatalog: listProjectIntegrationCatalogMock,
    listProjectIntegrationSettings: listProjectIntegrationSettingsMock,
    updateProjectIntegrationSettings: updateProjectIntegrationSettingsMock,
  };
});

vi.mock('../../adapters/registry.js', () => ({
  getAdapter: getAdapterMock,
}));

const { registerProjectIntegrationRoutes } = await import('./projectIntegrations.js');

const adminAuth: AuthInfo = {
  id: 'admin-1',
  name: 'admin',
  role: 'admin',
  organizationId: null,
  projectId: null,
  capabilities: [],
};

describe('project integration routes', () => {
  beforeEach(() => {
    listProjectIntegrationSettingsMock.mockReset();
    createProjectIntegrationSettingsMock.mockReset();
    discoverProjectIntegrationSettingsMock.mockReset();
    listProjectIntegrationCatalogMock.mockReset();
    updateProjectIntegrationSettingsMock.mockReset();
    getAdapterMock.mockReset();
  });

  it('lists project integrations as canonical DTOs', async () => {
    listProjectIntegrationSettingsMock.mockResolvedValue([integration()]);
    const app = buildIntegrationTestServer();

    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects/project-1/integrations',
    });

    expect(res.statusCode, res.body).toBe(200);
    expect(JSON.parse(res.body)).toEqual([integrationDto()]);
    expect(listProjectIntegrationSettingsMock).toHaveBeenCalledWith(expect.anything(), {
      projectId: 'project-1',
    });
    await app.close();
  });

  it('creates a project integration through the canonical request body', async () => {
    createProjectIntegrationSettingsMock.mockResolvedValue(integration({
      id: 'integration-2',
      name: 'Jira import',
      config: { projectKey: 'OPS' },
      hasCredentials: true,
    }));
    const app = buildIntegrationTestServer();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/projects/project-1/integrations',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        provider: 'jira',
        name: 'Jira import',
        config: { projectKey: 'OPS' },
        credentials: {
          baseUrl: 'https://example.atlassian.net',
          email: 'ops@example.com',
          apiToken: 'secret',
        },
        enabled: true,
      }),
    });

    expect(res.statusCode, res.body).toBe(201);
    expect(JSON.parse(res.body)).toMatchObject({
      id: 'integration-2',
      name: 'Jira import',
      config: { projectKey: 'OPS' },
      hasCredentials: true,
    });
    expect(createProjectIntegrationSettingsMock).toHaveBeenCalledWith(expect.anything(), {
      projectId: 'project-1',
      provider: 'jira',
      name: 'Jira import',
      config: { projectKey: 'OPS' },
      credentialsRef: undefined,
      credentials: {
        baseUrl: 'https://example.atlassian.net',
        email: 'ops@example.com',
        apiToken: 'secret',
      },
      enabled: true,
    });
    await app.close();
  });

  it('discovers integration settings using the adapter discover capability lookup', async () => {
    discoverProjectIntegrationSettingsMock.mockResolvedValue(discoveryResult());
    const discoverCapability = vi.fn();
    getAdapterMock.mockImplementation((provider: string) =>
      provider === 'jira' ? { capabilities: { discover: discoverCapability } } : undefined
    );
    const app = buildIntegrationTestServer();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/projects/project-1/integrations/discover',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        provider: 'jira',
        config: { projectKey: 'OPS' },
        credentials: { apiToken: 'secret' },
      }),
    });

    expect(res.statusCode, res.body).toBe(200);
    expect(JSON.parse(res.body)).toEqual(discoveryResult());
    const call = discoverProjectIntegrationSettingsMock.mock.calls[0]?.[1];
    expect(call).toMatchObject({
      projectId: 'project-1',
      provider: 'jira',
      config: { projectKey: 'OPS' },
      credentials: { apiToken: 'secret' },
    });
    expect(call.discoverCapabilityForProvider('jira')).toBe(discoverCapability);
    expect(call.discoverCapabilityForProvider('unknown')).toBeUndefined();
    expect(getAdapterMock).toHaveBeenCalledWith('jira');
    expect(getAdapterMock).toHaveBeenCalledWith('unknown');
    await app.close();
  });

  it('lists integration catalog options using the adapter catalog capability lookup', async () => {
    listProjectIntegrationCatalogMock.mockResolvedValue(catalogResult());
    const catalogCapability = vi.fn();
    getAdapterMock.mockImplementation((provider: string) =>
      provider === 'jira' ? { capabilities: { catalog: catalogCapability } } : undefined
    );
    const app = buildIntegrationTestServer();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/projects/project-1/integrations/catalog',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        provider: 'jira',
        resource: 'projects',
        params: { query: 'ops' },
        credentials: { apiToken: 'secret' },
      }),
    });

    expect(res.statusCode, res.body).toBe(200);
    expect(JSON.parse(res.body)).toEqual(catalogResult());
    const call = listProjectIntegrationCatalogMock.mock.calls[0]?.[1];
    expect(call).toMatchObject({
      projectId: 'project-1',
      provider: 'jira',
      resource: 'projects',
      params: { query: 'ops' },
      credentials: { apiToken: 'secret' },
    });
    expect(call.catalogCapabilityForProvider('jira')).toBe(catalogCapability);
    expect(call.catalogCapabilityForProvider('unknown')).toBeUndefined();
    expect(getAdapterMock).toHaveBeenCalledWith('jira');
    expect(getAdapterMock).toHaveBeenCalledWith('unknown');
    await app.close();
  });

  it('updates an integration through the canonical patch body', async () => {
    updateProjectIntegrationSettingsMock.mockResolvedValue(integration({
      enabled: false,
      config: { projectKey: 'OPS', statusMap: { Done: 'done' } },
    }));
    const app = buildIntegrationTestServer();

    const res = await app.inject({
      method: 'PATCH',
      url: '/v1/projects/project-1/integrations/integration-1',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        name: 'Jira ops',
        enabled: false,
        config: { projectKey: 'OPS', statusMap: { Done: 'done' } },
        credentials: null,
      }),
    });

    expect(res.statusCode, res.body).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({
      id: 'integration-1',
      enabled: false,
      config: { projectKey: 'OPS', statusMap: { Done: 'done' } },
    });
    expect(updateProjectIntegrationSettingsMock).toHaveBeenCalledWith(expect.anything(), {
      projectId: 'project-1',
      integrationId: 'integration-1',
      name: 'Jira ops',
      config: { projectKey: 'OPS', statusMap: { Done: 'done' } },
      credentialsRef: undefined,
      credentials: null,
      enabled: false,
    });
    await app.close();
  });

  it('rejects invalid create bodies before calling core writes', async () => {
    const app = buildIntegrationTestServer();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/projects/project-1/integrations',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        config: { projectKey: 'OPS' },
      }),
    });

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error.code).toBe('bad_request');
    expect(createProjectIntegrationSettingsMock).not.toHaveBeenCalled();
    await app.close();
  });

  it('rejects invalid discover, catalog, and update bodies before core calls', async () => {
    const app = buildIntegrationTestServer();

    const discoverRes = await app.inject({
      method: 'POST',
      url: '/v1/projects/project-1/integrations/discover',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ config: {} }),
    });
    const catalogRes = await app.inject({
      method: 'POST',
      url: '/v1/projects/project-1/integrations/catalog',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ provider: 'jira' }),
    });
    const updateRes = await app.inject({
      method: 'PATCH',
      url: '/v1/projects/project-1/integrations/integration-1',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ enabled: 'false' }),
    });

    expect(discoverRes.statusCode).toBe(400);
    expect(catalogRes.statusCode).toBe(400);
    expect(updateRes.statusCode).toBe(400);
    expect(discoverProjectIntegrationSettingsMock).not.toHaveBeenCalled();
    expect(listProjectIntegrationCatalogMock).not.toHaveBeenCalled();
    expect(updateProjectIntegrationSettingsMock).not.toHaveBeenCalled();
    await app.close();
  });
});

function buildIntegrationTestServer(_identity: AuthInfo = adminAuth) {
  const app = Fastify({ logger: false });
  registerProjectIntegrationRoutes(app, {
    pool: {} as Pool,
    auth: () => async () => {},
  });
  return app;
}

function integration(overrides: Partial<CoreProjectIntegration> = {}): CoreProjectIntegration {
  return {
    id: 'integration-1',
    projectId: 'project-1',
    provider: 'jira',
    name: 'Jira',
    config: { projectKey: 'OPS' },
    credentialsRef: 'secret://jira',
    hasCredentials: true,
    enabled: true,
    createdAt: new Date('2026-06-30T08:00:00.000Z'),
    updatedAt: new Date('2026-06-30T08:15:00.000Z'),
    ...overrides,
  };
}

function integrationDto() {
  return {
    id: 'integration-1',
    projectId: 'project-1',
    provider: 'jira',
    name: 'Jira',
    config: { projectKey: 'OPS' },
    credentialsRef: 'secret://jira',
    hasCredentials: true,
    enabled: true,
    createdAt: '2026-06-30T08:00:00.000Z',
    updatedAt: '2026-06-30T08:15:00.000Z',
  };
}

function discoveryResult(): CoreProjectIntegrationDiscoveryResult {
  return {
    provider: 'jira',
    config: {
      projectKey: 'OPS',
      statusMap: { Done: 'done' },
    },
    warnings: [],
  };
}

function catalogResult(): CoreProjectIntegrationCatalogResult {
  return {
    provider: 'jira',
    resource: 'projects',
    options: [{
      value: 'OPS',
      label: 'Operations',
      detail: 'Jira project',
    }],
  };
}
