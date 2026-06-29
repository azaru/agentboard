import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import type { AuthInfo } from '../auth.js';
import { registerProjectDashboardRoutes } from './projectDashboard.js';

const adminAuth: AuthInfo = {
  id: 'admin-1',
  name: 'admin',
  role: 'admin',
  organizationId: null,
  projectId: null,
  capabilities: [],
};

const workerAuth: AuthInfo = {
  ...adminAuth,
  id: 'worker-1',
  name: 'worker',
  role: 'worker',
};

describe('project dashboard routes', () => {
  it('returns the project-scoped dashboard aggregate for admins', async () => {
    const now = new Date('2026-06-25T12:00:00.000Z');
    const query = vi.fn(async (sql: string, params?: unknown[]) => {
      if (sql.includes("type = 'clarification.question_opened'")) return { rows: [] };
      if (sql.includes('JOIN project_workflow')) {
        expect(['api-project', 'project-1']).toContain(params?.[0]);
        return { rows: [projectRow(now)] };
      }
      if (sql.includes('FROM project_workflow WHERE project_id = $1')) {
        return { rows: [{
          project_id: 'project-1',
          config: { doneState: 'done', states: { review: { transitions: ['done'] } } },
          config_yaml: 'states: {}',
          next_task_seq: 1,
        }] };
      }
      if (sql.includes('type = ANY')) return { rows: [] };
      if (sql.includes('GROUP BY state')) return { rows: [{ state: 'ready', count: '2' }] };
      if (sql.includes('FROM runs r')) return { rows: [] };
      if (sql.includes("type = 'workflow.verify_failed'")) return { rows: [] };
      if (sql.includes(') issues')) return { rows: [] };
      if (sql.includes('FROM documentation_sync_issues')) return { rows: [] };
      throw new Error(`unexpected query: ${sql}`);
    });
    const app = buildDashboardTestServer({ query }, adminAuth);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects/api-project/dashboard?windowDays=7',
    });

    expect(res.statusCode, res.body).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({
      projectId: 'project-1',
      metrics: { windowDays: 7 },
      taskStateCounts: [{ state: 'ready', count: 2 }],
      openClarifications: [],
      outboxIssues: [],
      syncIssues: [],
    });
    await app.close();
  });

  it('rejects non-admin dashboard reads before hitting the database', async () => {
    const query = vi.fn();
    const app = buildDashboardTestServer({ query }, workerAuth);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects/project-1/dashboard',
    });

    expect(res.statusCode).toBe(403);
    expect(JSON.parse(res.body).error.code).toBe('forbidden');
    expect(query).not.toHaveBeenCalled();
    await app.close();
  });

  it('rejects invalid dashboard windows', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('JOIN project_workflow')) return { rows: [projectRow(new Date())] };
      return { rows: [] };
    });
    const app = buildDashboardTestServer({ query }, adminAuth);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects/api-project/dashboard?windowDays=never',
    });

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error.code).toBe('bad_request');
    await app.close();
  });
});

function buildDashboardTestServer(
  db: { query: ReturnType<typeof vi.fn> },
  identity: AuthInfo
) {
  const app = Fastify({ logger: false });
  registerProjectDashboardRoutes(app, {
    pool: db as unknown as Pool,
    auth: routeKey => async (_req, reply) => {
      if (routeKey === 'projects:dashboard:read' && identity.role !== 'admin') {
        return reply.code(403).send({ error: { code: 'forbidden', message: 'Insufficient role' } });
      }
    },
    getAuth: () => identity,
    requireProjectAccess: (auth, projectId, reply) => {
      if (auth.role === 'admin' && (auth.projectId === null || auth.projectId === projectId)) return true;
      reply.code(403).send({ error: { code: 'forbidden', message: 'Token is not scoped to this project' } });
      return false;
    },
  });
  return app;
}

function projectRow(now: Date) {
  return {
    id: 'project-1',
    organization_id: 'org-1',
    name: 'API Project',
    slug: 'api-project',
    template_key: 'software-team',
    config: { doneState: 'done', states: { review: { transitions: ['done'] } } },
    config_yaml: 'states: {}',
    created_at: now,
    updated_at: now,
  };
}
