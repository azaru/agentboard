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

    const workflow = await pool.query('SELECT 1 FROM project_workflow WHERE project_id = $1', [result.project.id]);
    const profiles = await pool.query('SELECT 1 FROM agent_profiles WHERE project_id = $1', [result.project.id]);
    const events = await pool.query('SELECT 1 FROM events WHERE project_id = $1', [result.project.id]);
    expect(workflow.rows).toHaveLength(0);
    expect(profiles.rows).toHaveLength(0);
    expect(events.rows).toHaveLength(0);

    await pool.query('DELETE FROM projects WHERE id = $1', [result.project.id]);
  });
});
