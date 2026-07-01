import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import type { AuthInfo } from '../auth.js';

const adapterProviderSummariesMock = vi.fn();
const adaptersWithCapabilityMock = vi.fn();
const createAdapterWebhookRuntimeMock = vi.fn();

vi.mock('../../adapters/registry.js', () => ({
  adapterProviderSummaries: adapterProviderSummariesMock,
  adaptersWithCapability: adaptersWithCapabilityMock,
}));

vi.mock('../../adapters/webhookRuntime.js', () => ({
  createAdapterWebhookRuntime: createAdapterWebhookRuntimeMock,
}));

const { registerAdapterRoutes } = await import('./adapters.js');

const adminAuth: AuthInfo = {
  id: 'admin-1',
  name: 'admin',
  role: 'admin',
  organizationId: null,
  projectId: null,
  capabilities: [],
};

describe('adapter routes', () => {
  beforeEach(() => {
    adapterProviderSummariesMock.mockReset();
    adaptersWithCapabilityMock.mockReset();
    createAdapterWebhookRuntimeMock.mockReset();
  });

  it('lists adapter provider summaries through the canonical admin endpoint', async () => {
    adapterProviderSummariesMock.mockReturnValue([{
      provider: 'jira',
      displayName: 'Jira',
      kind: 'work_items',
      supportsProjectIntegration: true,
      capabilities: ['workItems', 'discover', 'catalog'],
    }]);
    adaptersWithCapabilityMock.mockReturnValue([]);
    const app = await buildAdapterTestServer();

    const res = await app.inject({
      method: 'GET',
      url: '/v1/adapter-providers',
    });

    expect(res.statusCode, res.body).toBe(200);
    expect(JSON.parse(res.body)).toEqual([{
      provider: 'jira',
      displayName: 'Jira',
      kind: 'work_items',
      supportsProjectIntegration: true,
      capabilities: ['workItems', 'discover', 'catalog'],
    }]);
    expect(adapterProviderSummariesMock).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it('registers webhook adapter routes and forwards neutral request/runtime payloads', async () => {
    const runtime = { workItems: {} };
    const handle = vi.fn(async () => ({
      status: 202,
      body: { ok: true, accepted: true },
    }));
    adapterProviderSummariesMock.mockReturnValue([]);
    adaptersWithCapabilityMock.mockReturnValue([{
      provider: 'jira',
      capabilities: {
        webhooks: {
          method: 'POST',
          path: '/webhooks/jira',
          handle,
        },
      },
    }]);
    createAdapterWebhookRuntimeMock.mockReturnValue(runtime);
    const pool = {} as Pool;
    const app = await buildAdapterTestServer(adminAuth, pool);

    const res = await app.inject({
      method: 'POST',
      url: '/webhooks/jira?delivery=1',
      headers: {
        'x-delivery': 'delivery-1',
        'content-type': 'application/json',
      },
      payload: JSON.stringify({ issue: { key: 'OPS-1' } }),
    });

    expect(res.statusCode, res.body).toBe(202);
    expect(JSON.parse(res.body)).toEqual({ ok: true, accepted: true });
    expect(createAdapterWebhookRuntimeMock).toHaveBeenCalledWith(pool);
    expect(handle).toHaveBeenCalledWith({
      request: {
        body: { issue: { key: 'OPS-1' } },
        headers: expect.objectContaining({
          'x-delivery': 'delivery-1',
        }),
        query: { delivery: '1' },
      },
      runtime,
    });
    await app.close();
  });

  it('rejects webhook capabilities that declare unsupported methods', async () => {
    adapterProviderSummariesMock.mockReturnValue([]);
    adaptersWithCapabilityMock.mockReturnValue([{
      provider: 'bad-provider',
      capabilities: {
        webhooks: {
          method: 'GET',
          path: '/webhooks/bad-provider',
          handle: vi.fn(),
        },
      },
    }]);

    await expect(buildAdapterTestServer()).rejects.toThrow(
      'Unsupported webhook method GET for adapter bad-provider',
    );
  });
});

async function buildAdapterTestServer(identity: AuthInfo = adminAuth, pool: Pool = {} as Pool) {
  const app = Fastify({ logger: false });
  await registerAdapterRoutes(app, {
    pool,
    auth: routeKey => async (_req, reply) => {
      if (routeKey === 'adapter-providers:list' && identity.role !== 'admin') {
        return reply.code(403).send({ error: { code: 'forbidden', message: 'Insufficient role' } });
      }
    },
  });
  return app;
}
