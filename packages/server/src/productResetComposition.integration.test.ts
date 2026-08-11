import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiKey, createProjectWithIntegrations, deleteProject } from '@agentboard/core';
import {
  createPool,
  migrate,
  shouldSkipIntegrationTests,
} from '@agentboard/core/infra';
import type { Pool } from 'pg';
import { buildServer } from './app.js';

const DATABASE_URL = process.env['DATABASE_URL'];

describe.skipIf(shouldSkipIntegrationTests())('product-reset server composition', () => {
  let pool: Pool;
  let app: Awaited<ReturnType<typeof buildServer>>;
  let projectA: { id: string; slug: string };
  let projectB: { id: string; slug: string };
  let adminToken: string;
  let scopedWorkerToken: string;

  beforeAll(async () => {
    pool = createPool(DATABASE_URL);
    await migrate(DATABASE_URL);
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    projectA = await createProjectWithIntegrations(pool, {
      name: `Product reset composition A ${suffix}`,
      slug: `product-reset-composition-a-${suffix}`,
    }).then(result => result.project);
    projectB = await createProjectWithIntegrations(pool, {
      name: `Product reset composition B ${suffix}`,
      slug: `product-reset-composition-b-${suffix}`,
    }).then(result => result.project);
    const admin = await createApiKey(pool, `product-reset-composition-admin-${suffix}`, 'admin');
    adminToken = admin.token;
    const worker = await createApiKey(pool, `product-reset-composition-worker-${suffix}`, 'worker', {
      projectId: projectA.id,
      capabilities: ['collaborative_edit'],
    });
    scopedWorkerToken = worker.token;
    app = await buildServer({
      pool,
      workspaceBaseUrl: 'https://agentboard.example.test',
      serveUi: false,
    });
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    if (!pool) return;
    await pool.query('DELETE FROM runner_pairings WHERE project_id = ANY($1::uuid[])', [[projectA.id, projectB.id]]);
    await pool.query('DELETE FROM runner_registrations WHERE project_id = ANY($1::uuid[])', [[projectA.id, projectB.id]]);
    await pool.query('DELETE FROM api_keys WHERE project_id = ANY($1::uuid[]) OR name LIKE $2', [[projectA.id, projectB.id], 'product-reset-composition-%']);
    await deleteProject(pool, projectA.slug);
    await deleteProject(pool, projectB.slug);
    await pool.end();
  });

  it('mounts pairing create and exchange, with exchange remaining unauthenticated', async () => {
    const created = await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectA.id}/runner-pairings`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { name: 'Composition test runner' },
    });
    expect(created.statusCode).toBe(201);
    const pairing = JSON.parse(created.body) as { pairingCode: string };

    const exchanged = await app.inject({
      method: 'POST',
      url: '/v1/runner-pairings/exchange',
      payload: {
        pairingCode: pairing.pairingCode,
        runnerKey: 'composition-test-runner',
        name: 'Composition test runner',
        runnerVersion: '1.0.0',
        protocolVersion: '1',
        capabilities: [{ kind: 'collaborative_edit', stages: ['business_refinement'] }],
      },
    });
    expect(exchanged.statusCode).toBe(201);
    expect(JSON.parse(exchanged.body).runner.projectId).toBe(projectA.id);
  });

  it('enforces product-reset project scope in the mounted routes', async () => {
    const response = await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectB.id}/runners/unknown/heartbeat`,
      headers: { authorization: `Bearer ${scopedWorkerToken}` },
      payload: {},
    });
    expect(response.statusCode).toBe(403);
    expect(JSON.parse(response.body).error.code).toBe('forbidden');
  });
});
