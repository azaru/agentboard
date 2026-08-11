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

describe.skipIf(shouldSkipIntegrationTests())('retained server composition', () => {
  let pool: Pool;
  let app: Awaited<ReturnType<typeof buildServer>>;
  let projectA: { id: string; slug: string };
  let projectB: { id: string; slug: string };
  let adminToken: string;
  let scopedWorkerToken: string;
  let unscopedWorkerToken: string;

  beforeAll(async () => {
    pool = createPool(DATABASE_URL);
    await migrate(DATABASE_URL);
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    projectA = await createProjectWithIntegrations(pool, {
      name: `Retained server A ${suffix}`,
      slug: `retained-server-a-${suffix}`,
    }).then(result => result.project);
    projectB = await createProjectWithIntegrations(pool, {
      name: `Retained server B ${suffix}`,
      slug: `retained-server-b-${suffix}`,
    }).then(result => result.project);
    adminToken = (await createApiKey(pool, `retained-server-admin-${suffix}`, 'admin')).token;
    scopedWorkerToken = (await createApiKey(pool, `retained-server-scoped-${suffix}`, 'worker', {
      projectId: projectA.id,
      capabilities: ['execution'],
    })).token;
    unscopedWorkerToken = (await createApiKey(pool, `retained-server-unscoped-${suffix}`, 'worker')).token;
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
    await pool.query('DELETE FROM api_keys WHERE name LIKE $1', ['retained-server-%']);
    await deleteProject(pool, projectA.slug);
    await deleteProject(pool, projectB.slug);
    await pool.end();
  });

  it('keeps health and project-scoped project/integration reads', async () => {
    const health = await app.inject({ method: 'GET', url: '/health' });
    const adminProjects = await app.inject({
      method: 'GET',
      url: '/v1/projects',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const scopedProjects = await app.inject({
      method: 'GET',
      url: '/v1/projects',
      headers: { authorization: `Bearer ${scopedWorkerToken}` },
    });
    const scopedIntegrations = await app.inject({
      method: 'GET',
      url: `/v1/projects/${projectA.id}/integrations`,
      headers: { authorization: `Bearer ${scopedWorkerToken}` },
    });

    expect(health.statusCode).toBe(200);
    expect(adminProjects.statusCode).toBe(200);
    expect(JSON.parse(scopedProjects.body).map((project: { id: string }) => project.id)).toEqual([projectA.id]);
    expect(scopedIntegrations.statusCode).toBe(200);
  });

  it('rejects unscoped and cross-project worker access', async () => {
    const unscoped = await app.inject({
      method: 'GET',
      url: '/v1/projects',
      headers: { authorization: `Bearer ${unscopedWorkerToken}` },
    });
    const crossProject = await app.inject({
      method: 'GET',
      url: `/v1/projects/${projectB.id}`,
      headers: { authorization: `Bearer ${scopedWorkerToken}` },
    });

    expect(unscoped.statusCode).toBe(403);
    expect(crossProject.statusCode).toBe(403);
  });

  it('does not mount legacy route families', async () => {
    for (const url of [
      '/v1/adapter-providers',
      '/v1/events',
      '/v1/runs?status=pending',
      `/v1/projects/${projectA.id}/tasks`,
    ]) {
      const response = await app.inject({
        method: 'GET',
        url,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(response.statusCode, url).toBe(404);
    }
  });
});
