import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { parseProductResetPairingConfig } from './config.js';
import { pairProductResetRunner } from './entrypoint.js';
import { exchangeProductResetRunnerPairing } from './pairing.js';

describe('product-reset runner pairing', () => {
  it('bootstraps without AGENTBOARD_TOKEN or a runnerId', () => {
    delete process.env.AGENTBOARD_TOKEN;
    const config = parseProductResetPairingConfig({
      url: 'https://agentboard.example.test',
      runnerKey: 'runner-key',
      runnerName: 'customer-runner',
    });
    expect(config).toMatchObject({
      url: 'https://agentboard.example.test',
      runnerKey: 'runner-key',
      runnerName: 'customer-runner',
    });
    expect(config).not.toHaveProperty('token');
    expect(config).not.toHaveProperty('runnerId');
  });

  it('exchanges a one-time code and returns the token without persisting it', async () => {
    const api = {
      exchangeRunnerPairing: vi.fn().mockResolvedValue({
        runner: { id: 'runner-1', runnerKey: 'runner-key' },
        runnerToken: 'one-time-secret',
      }),
    };

    const result = await exchangeProductResetRunnerPairing(api, {
      pairingCode: 'pairing-code',
      runnerKey: 'runner-key',
      name: 'customer-runner',
    });

    expect(result).toEqual({
      runnerId: 'runner-1',
      runnerKey: 'runner-key',
      runnerToken: 'one-time-secret',
    });
    expect(api.exchangeRunnerPairing).toHaveBeenCalledWith(expect.objectContaining({
      pairingCode: 'pairing-code',
      runnerKey: 'runner-key',
    }));
  });

  it('does not log or write the returned token', async () => {
    const api = {
      exchangeRunnerPairing: vi.fn().mockResolvedValue({
        runner: { id: 'runner-1', runnerKey: 'runner-key' },
        runnerToken: 'one-time-secret',
      }),
    };
    const writeSpy = vi.spyOn(process.stdout, 'write');
    await exchangeProductResetRunnerPairing(api, {
      pairingCode: 'pairing-code',
      runnerKey: 'runner-key',
      name: 'customer-runner',
    });
    expect(writeSpy).not.toHaveBeenCalled();
    writeSpy.mockRestore();
  });

  it('bootstraps from pairing config alone and returns the token once', async () => {
    delete process.env.AGENTBOARD_TOKEN;
    const root = mkdtempSync(join(tmpdir(), 'agentboard-pairing-'));
    const configPath = join(root, 'pairing.yaml');
    writeFileSync(configPath, [
      'url: https://agentboard.example.test',
      'runnerKey: runner-key',
      'runnerName: customer-runner',
    ].join('\n'));
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({
      runner: {
        id: 'runner-1',
        projectId: 'project-1',
        runnerKey: 'runner-key',
        name: 'customer-runner',
        runnerVersion: 'product-reset-runner',
        protocolVersion: 'product-reset.v1',
        capabilities: [{ kind: 'collaborative_edit', stages: ['business_refinement', 'technical_resolution'] }],
        status: 'active',
        lastSeenAt: null,
        createdAt: '2026-08-10T10:00:00.000Z',
        updatedAt: '2026-08-10T10:00:00.000Z',
      },
      runnerToken: 'one-time-secret',
    }), { status: 201 }));
    const writeSpy = vi.spyOn(process.stdout, 'write');

    try {
      const result = await pairProductResetRunner(configPath, 'pairing-code');
      expect(result).toEqual({ runnerId: 'runner-1', runnerKey: 'runner-key', runnerToken: 'one-time-secret' });
      expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: 'POST' });
      expect(writeSpy).not.toHaveBeenCalled();
    } finally {
      writeSpy.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
