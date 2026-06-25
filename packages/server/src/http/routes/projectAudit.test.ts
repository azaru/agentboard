import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import type { AuthInfo } from '../auth.js';
import { registerProjectAuditRoutes } from './projectAudit.js';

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

describe('project audit routes', () => {
  it('exports project-scoped audit records for admins', async () => {
    const query = vi.fn(async (sql: string, params?: unknown[]) => {
      if (sql.includes('FROM projects')) {
        expect(params).toEqual(['api-project']);
        return { rows: [projectRow()] };
      }
      expect(sql).toContain('FROM events');
      expect(params).toEqual([
        'project-1',
        'alice',
        'policy.blocked',
        new Date('2026-06-01T00:00:00.000Z'),
        25,
      ]);
      return {
        rows: [eventRow({
          type: 'policy.blocked',
          actor: 'alice',
          payload: { reasons: ['missing_green_verify'] },
        })],
      };
    });
    const app = buildAuditTestServer({ query }, adminAuth);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects/api-project/audit?actor=alice&type=policy.blocked&since=2026-06-01T00%3A00%3A00.000Z&limit=25',
    });

    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual([{
      id: 'event-1',
      occurredAt: '2026-06-25T10:00:00.000Z',
      actor: 'alice',
      action: 'policy.blocked',
      target: { projectId: 'project-1', taskId: 'task-1', runId: null },
      result: 'blocked',
      payload: { reasons: ['missing_green_verify'] },
    }]);
    await app.close();
  });

  it('rejects non-admin audit export before hitting the database', async () => {
    const query = vi.fn();
    const app = buildAuditTestServer({ query }, workerAuth);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects/project-1/audit',
    });

    expect(res.statusCode).toBe(403);
    expect(JSON.parse(res.body).error.code).toBe('forbidden');
    expect(query).not.toHaveBeenCalled();
    await app.close();
  });

  it('enforces project scoping after resolving slugs', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('FROM projects')) return { rows: [projectRow({ id: 'project-2' })] };
      return { rows: [] };
    });
    const scopedAdmin = { ...adminAuth, projectId: 'project-1' };
    const app = buildAuditTestServer({ query }, scopedAdmin);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects/api-project/audit',
    });

    expect(res.statusCode).toBe(403);
    expect(JSON.parse(res.body).error.message).toContain('not scoped');
    expect(query).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it('rejects invalid audit filters', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('FROM projects')) return { rows: [projectRow()] };
      return { rows: [] };
    });
    const app = buildAuditTestServer({ query }, adminAuth);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects/api-project/audit?since=not-a-date',
    });

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error.code).toBe('bad_request');
    expect(query).toHaveBeenCalledTimes(1);
    await app.close();
  });
});

function buildAuditTestServer(
  db: { query: ReturnType<typeof vi.fn> },
  identity: AuthInfo
) {
  const app = Fastify({ logger: false });
  registerProjectAuditRoutes(app, {
    pool: db as unknown as Pool,
    auth: routeKey => async (_req, reply) => {
      if (routeKey === 'projects:audit:export' && identity.role !== 'admin') {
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

function projectRow(overrides: Partial<{ id: string; slug: string }> = {}) {
  return {
    id: 'project-1',
    organization_id: 'org-1',
    name: 'API Project',
    slug: 'api-project',
    template_key: 'software-team',
    config: { states: {} },
    config_yaml: 'states: {}',
    created_at: new Date('2026-06-25T09:00:00.000Z'),
    updated_at: new Date('2026-06-25T09:00:00.000Z'),
    ...overrides,
  };
}

function eventRow(overrides: Partial<{
  id: string;
  occurred_at: Date;
  type: string;
  project_id: string | null;
  task_id: string | null;
  run_id: string | null;
  actor: string;
  payload: Record<string, unknown>;
}> = {}) {
  return {
    id: 'event-1',
    occurred_at: new Date('2026-06-25T10:00:00.000Z'),
    type: 'task.state_changed',
    project_id: 'project-1',
    task_id: 'task-1',
    run_id: null,
    actor: 'alice',
    payload: {},
    ...overrides,
  };
}
