import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import type { AuthInfo } from '../auth.js';
import { registerProjectAdoptionRoutes } from './projectAdoption.js';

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

describe('project adoption routes', () => {
  it('returns project-scoped adoption for admins', async () => {
    const now = new Date('2026-06-25T12:00:00.000Z');
    const query = vi.fn(async (sql: string, params?: unknown[]) => {
      if (sql.includes('JOIN project_workflow') && params?.[0] === 'api-project') {
        expect(params?.[0]).toBe('api-project');
        return { rows: [projectRow(now)] };
      }
      if (sql.includes('JOIN project_workflow') && params?.[0] === 'project-1') {
        return { rows: [projectRow(now)] };
      }
      if (sql.includes('FROM project_workflow') && params?.[0] === 'project-1') {
        return {
          rows: [{
            project_id: 'project-1',
            config: { doneState: 'done', states: {} },
            config_yaml: 'states: {}',
            next_task_seq: 1,
          }],
        };
      }
      if (sql.includes('type = ANY')) {
        expect(params?.[0]).toBe('project-1');
        return { rows: [{
          occurred_at: now,
          type: 'task.claimed',
          task_id: 'task-1',
          actor: 'alice',
          payload: { source: 'attended-cli', worker: 'alice' },
        }] };
      }
      if (sql.includes('FROM documentation_documents')) return { rows: [{ count: '2' }] };
      if (sql.includes('FROM design_decisions')) return { rows: [{ count: '1' }] };
      throw new Error(`unexpected query: ${sql}`);
    });
    const app = buildAdoptionTestServer({ query }, adminAuth);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects/api-project/adoption?windowDays=7',
    });

    expect(res.statusCode, res.body).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({
      windowDays: 7,
      attendedWorkersActive: 1,
      attendedTasksClaimed: 1,
      memoryDocuments: 2,
      acceptedDecisions: 1,
      memoryAccumulating: true,
    });
    await app.close();
  });

  it('rejects non-admin adoption reads before hitting the database', async () => {
    const query = vi.fn();
    const app = buildAdoptionTestServer({ query }, workerAuth);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects/project-1/adoption',
    });

    expect(res.statusCode).toBe(403);
    expect(JSON.parse(res.body).error.code).toBe('forbidden');
    expect(query).not.toHaveBeenCalled();
    await app.close();
  });

  it('rejects admins scoped to a different project', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('JOIN project_workflow')) return { rows: [projectRow(new Date())] };
      throw new Error(`unexpected query: ${sql}`);
    });
    const app = buildAdoptionTestServer({ query }, { ...adminAuth, projectId: 'project-other' });

    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects/api-project/adoption',
    });

    expect(res.statusCode).toBe(403);
    expect(JSON.parse(res.body).error.code).toBe('forbidden');
    expect(query).toHaveBeenCalledTimes(1);
    await app.close();
  });
});

function buildAdoptionTestServer(
  db: { query: ReturnType<typeof vi.fn> },
  identity: AuthInfo,
) {
  const app = Fastify({ logger: false });
  registerProjectAdoptionRoutes(app, {
    pool: db as unknown as Pool,
    auth: routeKey => async (_req, reply) => {
      if (routeKey === 'projects:adoption:read' && identity.role !== 'admin') {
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
    config: { doneState: 'done', states: {} },
    config_yaml: 'states: {}',
    created_at: now,
    updated_at: now,
  };
}
