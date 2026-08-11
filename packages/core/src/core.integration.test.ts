import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createProjectWithIntegrations,
  getProject,
  listProjects,
  shouldSkipIntegrationTests,
} from './index.js';
import { createPool, migrate } from './infra.js';
import type pg from 'pg';

const DATABASE_URL = process.env['DATABASE_URL'];

describe.skipIf(shouldSkipIntegrationTests())('canonical project persistence', () => {
  let pool: pg.Pool;

  beforeAll(async () => {
    await migrate(DATABASE_URL);
    pool = createPool(DATABASE_URL);
  });

  afterAll(async () => {
    await pool.end();
  });

  it('provisions a project and integrations without workflow side effects', async () => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const result = await createProjectWithIntegrations(pool, {
      name: `Canonical project ${suffix}`,
      slug: `canonical-project-${suffix}`,
      integrations: [{ provider: 'github_prs', config: { repository: 'acme/example' } }],
    });

    expect(result.project).toMatchObject({
      organizationId: expect.any(String),
      slug: `canonical-project-${suffix}`,
      name: `Canonical project ${suffix}`,
    });
    expect(Object.keys(result.project).sort()).toEqual([
      'createdAt',
      'id',
      'name',
      'organizationId',
      'slug',
      'updatedAt',
    ]);
    expect(result.integrations).toHaveLength(1);
    expect(await getProject(pool, result.project.id)).toEqual(result.project);
    expect((await listProjects(pool)).some(project => project.id === result.project.id)).toBe(true);

    const legacy = await pool.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public'
         AND table_name = ANY($1::text[])
       ORDER BY table_name`,
      [['project_workflow', 'agent_profiles', 'events']],
    );
    expect(legacy.rows).toEqual([]);

    await pool.query('DELETE FROM projects WHERE id = $1', [result.project.id]);
  });
});
