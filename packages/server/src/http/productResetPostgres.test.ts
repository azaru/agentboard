import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import type { RunnerCapability } from '@agentboard/contracts';
import {
  capabilityAllows,
  createPairing,
  getAuthenticatedRunner,
  listRepositories,
  runnerCapabilityAllows,
} from './productResetPostgres.js';

function fakePool(rows: unknown[]): Pool {
  return { query: vi.fn().mockResolvedValue({ rows, rowCount: rows.length }) } as unknown as Pool;
}

const collaborative: RunnerCapability = {
  kind: 'collaborative_edit',
  stages: ['business_refinement', 'technical_resolution'],
};

describe('product-reset PostgreSQL boundary', () => {
  it('treats an empty API-key scope as no capability', () => {
    expect(capabilityAllows([], 'collaborative_edit')).toBe(false);
    expect(capabilityAllows(['execution'], 'collaborative_edit')).toBe(false);
    expect(capabilityAllows(['collaborative_edit'], 'collaborative_edit')).toBe(true);
  });

  it('checks the runner primitive and stage independently', () => {
    expect(runnerCapabilityAllows([collaborative], 'collaborative_edit', 'business_refinement')).toBe(true);
    expect(runnerCapabilityAllows([collaborative], 'collaborative_edit', 'implementation')).toBe(false);
    expect(runnerCapabilityAllows([collaborative], 'execution', 'implementation')).toBe(false);
  });

  it('stores only a hash and returns the pairing secret once', async () => {
    const pool = fakePool([{
      id: 'pair-1', project_id: 'project-1', code_hash: '0'.repeat(64),
      expires_at: new Date(Date.now() + 60_000), consumed_at: null, consumed_by_runner_id: null,
      created_by: 'admin-1', name: 'runner', created_at: new Date(),
    }]);
    const created = await createPairing(pool, {
      projectId: 'project-1', createdBy: 'admin-1', name: 'runner',
      expiresAt: new Date(Date.now() + 60_000),
    });
    expect(created.pairingCode).toMatch(/^ab_pair_/);
    const params = (pool.query as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1] as unknown[];
    expect(params[1]).toMatch(/^[0-9a-f]{64}$/);
    expect(params[1]).not.toBe(created.pairingCode);
  });

  it('requires a project-scoped active runner bound to the API key', async () => {
    const pool = fakePool([{
      id: 'runner-1', project_id: 'project-1', api_key_id: 'key-1', runner_key: 'customer-runner',
      name: 'runner', runner_version: '1', protocol_version: 'product-reset/1',
      capabilities: [collaborative], status: 'active', metadata: {}, last_seen_at: null,
      created_at: new Date(), updated_at: new Date(),
    }]);
    const found = await getAuthenticatedRunner(pool, { projectId: 'project-1', apiKeyId: 'key-1', runnerId: 'runner-1' });
    expect(found?.registration.id).toBe('runner-1');
    expect((pool.query as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1]).toEqual(['project-1', 'runner-1']);
  });

  it('resolves a claim owner by the unique project-scoped API-key binding', async () => {
    const pool = fakePool([{
      id: 'runner-1', project_id: 'project-1', api_key_id: 'key-1', runner_key: 'customer-runner',
      name: 'runner', runner_version: '1', protocol_version: 'product-reset/1',
      capabilities: [collaborative], status: 'active', metadata: {}, last_seen_at: null,
      created_at: new Date(), updated_at: new Date(),
    }]);
    const found = await getAuthenticatedRunner(pool, { projectId: 'project-1', apiKeyId: 'key-1' });
    expect(found?.registration.id).toBe('runner-1');
    expect(found?.apiKeyId).toBe('key-1');
  });

  it('maps repository identity without accepting a local path', async () => {
    const pool = fakePool([{
      id: 'repo-1', project_id: 'project-1', integration_id: 'github-1', external_id: '42',
      owner: 'acme', name: 'app', full_name: 'acme/app', web_url: 'https://github.com/acme/app',
      mapping_key: 'main', default_branch: 'main', enabled: true,
      metadata: {}, created_at: new Date(), updated_at: new Date(),
    }]);
    const repositories = await listRepositories(pool, { projectId: 'project-1', enabledOnly: true });
    expect(repositories[0]).toMatchObject({ mappingKey: 'main', repository: { fullName: 'acme/app' } });
    expect(JSON.stringify(repositories[0])).not.toContain('path');
  });
});
