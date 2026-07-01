import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import type { AuthInfo } from '../auth.js';
import type { EventRow } from '@agentboard/core';

const getProjectMock = vi.fn();
const listEventsMock = vi.fn();

vi.mock('@agentboard/core', async () => {
  const actual = await vi.importActual<typeof import('@agentboard/core')>('@agentboard/core');
  return {
    ...actual,
    getProject: getProjectMock,
    listEvents: listEventsMock,
  };
});

const { registerEventRoutes } = await import('./events.js');

const adminAuth: AuthInfo = {
  id: 'admin-1',
  name: 'admin',
  role: 'admin',
  organizationId: null,
  projectId: null,
  capabilities: [],
};

describe('event routes', () => {
  beforeEach(() => {
    getProjectMock.mockReset();
    listEventsMock.mockReset();
  });

  it('lists events with canonical project-scoped filters', async () => {
    getProjectMock.mockResolvedValue({ id: 'project-1' });
    listEventsMock.mockResolvedValue([
      eventRow({
        id: 'event-1',
        projectId: 'project-1',
        taskId: 'task-1',
        payload: { taskKey: '1' },
      }),
    ]);
    const app = buildEventsTestServer();

    const res = await app.inject({
      method: 'GET',
      url: '/v1/events?project=api-project&task=1&type=task.created&since=10',
    });

    expect(res.statusCode, res.body).toBe(200);
    expect(getProjectMock).toHaveBeenCalledWith(expect.anything(), 'api-project');
    expect(listEventsMock).toHaveBeenCalledWith(expect.anything(), {
      sinceId: '10',
      taskKey: '1',
      projectId: 'project-1',
      type: 'task.created',
      limit: 500,
    });
    expect(JSON.parse(res.body)).toEqual([{
      id: 'event-1',
      occurredAt: '2026-06-30T09:00:00.000Z',
      type: 'task.created',
      projectId: 'project-1',
      taskId: 'task-1',
      runId: null,
      actor: 'system',
      payload: { taskKey: '1' },
    }]);
    await app.close();
  });

  it('streams events as canonical contract DTOs', async () => {
    getProjectMock.mockResolvedValue({ id: 'project-1' });
    listEventsMock.mockResolvedValue([
      eventRow({
        id: 'event-2',
        projectId: 'project-1',
        payload: { state: 'ready-to-develop' },
      }),
    ]);
    const app = buildEventsTestServer();

    const res = await app.inject({
      method: 'GET',
      url: '/v1/events/stream?project=api-project&since=10',
    });

    expect(res.statusCode, res.body).toBe(200);
    expect(res.body).toContain('id: event-2');
    expect(res.body).toContain('data: {"id":"event-2","occurredAt":"2026-06-30T09:00:00.000Z","type":"task.created","projectId":"project-1","taskId":null,"runId":null,"actor":"system","payload":{"state":"ready-to-develop"}}');
    await app.close();
  });

  it('rejects unknown event query keys before hitting core', async () => {
    const app = buildEventsTestServer();

    const res = await app.inject({
      method: 'GET',
      url: '/v1/events?board=legacy-board',
    });

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error.code).toBe('bad_request');
    expect(getProjectMock).not.toHaveBeenCalled();
    expect(listEventsMock).not.toHaveBeenCalled();
    await app.close();
  });
});

function buildEventsTestServer(identity: AuthInfo = adminAuth) {
  const app = Fastify({ logger: false });
  registerEventRoutes(app, {
    pool: { query: vi.fn() } as unknown as Pool,
    auth: () => async () => undefined,
    getAuth: () => identity,
  });
  return app;
}

function eventRow(overrides: Partial<EventRow> = {}): EventRow {
  return {
    id: 'event-1',
    occurredAt: new Date('2026-06-30T09:00:00.000Z'),
    type: 'task.created',
    projectId: null,
    taskId: null,
    runId: null,
    actor: 'system',
    payload: {},
    ...overrides,
  };
}
