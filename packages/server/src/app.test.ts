import type { Pool } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProductResetHttpService } from './http/productResetService.js';
import { buildServer } from './app.js';

describe('server composition', () => {
  const apps: Array<Awaited<ReturnType<typeof buildServer>>> = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map(app => app.close()));
  });

  it('mounts the unauthenticated runner pairing exchange through the real app', async () => {
    const exchangeRunnerPairing = vi.fn().mockResolvedValue({
      runner: {
        id: 'runner-1',
        projectId: 'project-1',
        runnerKey: 'runner-key',
        name: 'Customer runner',
        runnerVersion: '1.0.0',
        protocolVersion: '1',
        capabilities: [{ kind: 'collaborative_edit', stages: ['business_refinement'] }],
        status: 'active',
        lastSeenAt: '2026-08-10T12:00:00.000Z',
        createdAt: '2026-08-10T12:00:00.000Z',
        updatedAt: '2026-08-10T12:00:00.000Z',
      },
      runnerToken: 'runner-token',
    });
    const service = { exchangeRunnerPairing } as unknown as ProductResetHttpService;
    const app = await buildServer({
      pool: {} as Pool,
      workspaceBaseUrl: 'https://agentboard.example.test',
      serveUi: false,
      productResetService: service,
    });
    apps.push(app);

    const response = await app.inject({
      method: 'POST',
      url: '/v1/runner-pairings/exchange',
      payload: {
        pairingCode: 'one-time-code',
        runnerKey: 'runner-key',
        name: 'Customer runner',
        runnerVersion: '1.0.0',
        protocolVersion: '1',
        capabilities: [{ kind: 'collaborative_edit', stages: ['business_refinement'] }],
      },
    });

    expect(response.statusCode).toBe(201);
    expect(exchangeRunnerPairing).toHaveBeenCalledOnce();
  });

  it.each([
    ['', 'missing'],
    ['ftp://agentboard.example.test', 'unsupported protocol'],
    ['not a URL', 'malformed'],
  ])('rejects an unsafe public workspace URL (%s)', async (workspaceBaseUrl) => {
    const service = {} as ProductResetHttpService;
    await expect(buildServer({
      pool: {} as Pool,
      workspaceBaseUrl,
      serveUi: false,
      productResetService: service,
    })).rejects.toThrow('workspaceBaseUrl must be an absolute HTTP(S) URL');
  });

  it('does not accept an omitted public workspace URL', async () => {
    await expect(buildServer({
      pool: {} as Pool,
      serveUi: false,
      productResetService: {} as ProductResetHttpService,
    } as Parameters<typeof buildServer>[0])).rejects.toThrow();
  });

  it('fails startup explicitly when the production UI build is unavailable', async () => {
    await expect(buildServer({
      pool: {} as Pool,
      workspaceBaseUrl: 'https://agentboard.example.test',
      uiRoot: '/tmp/agentboard-ui-build-does-not-exist',
      productResetService: {} as ProductResetHttpService,
    })).rejects.toThrow('web build is missing or invalid');
  });
});
