import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import Fastify from 'fastify';
import type { FastifyInstance } from 'fastify';
import {
  createPool,
  migrate,
  applyBoardConfig,
  createProjectIntegration,
  getProject,
  getTaskByExternal,
  listRuns,
} from '@agentboard/core';
import type pg from 'pg';
import jiraAdapterPlugin from './index.js';

const DB_URL = process.env['DATABASE_URL'];

const BOARD_YAML = `
name: jira-test-board
initial_state: backlog
done_state: done

states:
  backlog:
    transitions: [in-progress, done]
  in-progress:
    on_enter:
      run_workflow: implement
    transitions: [done, backlog]
  done: {}
`;

const LEGACY_BOARD_YAML = `
name: jira-legacy-board
initial_state: backlog
done_state: done

states:
  backlog:
    transitions: [in-progress, done]
  in-progress:
    transitions: [done, backlog]
  done: {}

adapters:
  jira:
    project: LEGACY
    status_map:
      "In Progress": in-progress
      "Done": done
`;

describe.skipIf(!DB_URL)('jira adapter integration', () => {
  let pool: pg.Pool;
  let app: FastifyInstance;

  beforeAll(async () => {
    process.env['AGENTBOARD_CREDENTIALS_KEY'] = '0123456789abcdef0123456789abcdef';
    pool = createPool(DB_URL);
    await migrate(DB_URL);
  });

  afterAll(async () => {
    await app?.close();
    await pool.end();
  });

  beforeEach(async () => {
    // Clean up state for this board
    await pool.query(`DELETE FROM processed_webhooks WHERE provider = 'jira'`);
    await pool.query(`DELETE FROM runs WHERE task_id IN (
      SELECT t.id FROM tasks t
      JOIN boards b ON b.id = t.board_id
      WHERE b.name IN ('jira-test-board', 'jira-legacy-board')
    )`);
    await pool.query(`DELETE FROM comments WHERE task_id IN (
      SELECT t.id FROM tasks t
      JOIN boards b ON b.id = t.board_id
      WHERE b.name IN ('jira-test-board', 'jira-legacy-board')
    )`);
    await pool.query(`DELETE FROM context_docs WHERE task_id IN (
      SELECT t.id FROM tasks t
      JOIN boards b ON b.id = t.board_id
      WHERE b.name IN ('jira-test-board', 'jira-legacy-board')
    )`);
    await pool.query(`DELETE FROM events WHERE board_id IN (
      SELECT id FROM boards WHERE name IN ('jira-test-board', 'jira-legacy-board')
    )`);
    await pool.query(`DELETE FROM tasks WHERE board_id IN (
      SELECT id FROM boards WHERE name IN ('jira-test-board', 'jira-legacy-board')
    )`);
    await pool.query(`DELETE FROM boards WHERE name IN ('jira-test-board', 'jira-legacy-board')`);
    await applyBoardConfig(pool, BOARD_YAML);
    const project = await getProject(pool, 'jira-test-board');
    await createProjectIntegration(pool, project!.id, {
      provider: 'jira',
      config: {
        projectKey: 'AB',
        statusMap: {
          'In Progress': 'in-progress',
          Done: 'done',
        },
      },
      credentials: {
        baseUrl: 'https://jira.example.test',
        email: 'agent@example.test',
        apiToken: 'jira-token',
        webhookSecret: 'test-secret',
      },
    });

    // Recreate fastify app each time so pool is fresh
    if (app) {
      await app.close();
    }
    app = Fastify();
    await app.register(jiraAdapterPlugin, { pool });
    await app.ready();

    // Set env for secret check
    process.env['JIRA_WEBHOOK_SECRET'] = 'test-secret';
  });

  function makeRequest(body: object) {
    return app.inject({
      method: 'POST',
      url: '/v1/webhooks/jira?secret=test-secret',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify(body),
    });
  }

  // ---- issue_created ----
  it('issue_created creates a task in the mapped state', async () => {
    const res = await makeRequest({
      webhookEvent: 'jira:issue_created',
      issue: {
        id: '10001',
        key: 'AB-1',
        fields: {
          summary: 'Fix login bug',
          description: {
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: [{ type: 'text', text: 'Some description' }],
              },
            ],
          },
          status: { name: 'In Progress' },
          project: { key: 'AB' },
          updated: '2024-01-01T00:00:00.000Z',
        },
      },
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.ok).toBe(true);
    expect(json.action).toBe('task_created');

    const task = await getTaskByExternal(pool, 'jira', 'AB-1');
    expect(task).not.toBeNull();
    expect(task!.state).toBe('in-progress');
    expect(task!.title).toBe('Fix login bug');
    expect(task!.description).toBe('Some description');
  });

  // ---- Duplicate delivery → { duplicate: true } ----
  it('duplicate delivery_id returns duplicate: true on second request', async () => {
    const body = {
      webhookEvent: 'jira:issue_created',
      issue: {
        id: '20001',
        key: 'AB-2',
        fields: {
          summary: 'Duplicate test',
          status: { name: 'In Progress' },
          project: { key: 'AB' },
          updated: '2024-01-01T00:00:00.000Z',
        },
      },
    };

    const first = await makeRequest(body);
    expect(first.statusCode).toBe(200);
    expect(JSON.parse(first.body).duplicate).toBeUndefined();

    const second = await makeRequest(body);
    expect(second.statusCode).toBe(200);
    const secondJson = JSON.parse(second.body);
    expect(secondJson.duplicate).toBe(true);
  });

  // ---- status change → moveTask → trigger policy creates a run ----
  it('issue_updated with mapped status change moves task and creates a run via trigger', async () => {
    // First create the task via issue_created in backlog
    await makeRequest({
      webhookEvent: 'jira:issue_created',
      issue: {
        id: '30001',
        key: 'AB-3',
        fields: {
          summary: 'Implement feature',
          status: { name: 'Backlog' }, // unmapped → initial_state (backlog)
          project: { key: 'AB' },
          updated: '2024-01-01T00:00:00.000Z',
        },
      },
    });

    const createdTask = await getTaskByExternal(pool, 'jira', 'AB-3');
    expect(createdTask).not.toBeNull();
    expect(createdTask!.state).toBe('backlog');

    // Now send a status change to "In Progress"
    const res = await makeRequest({
      webhookEvent: 'jira:issue_updated',
      issue: {
        id: '30001',
        key: 'AB-3',
        fields: {
          summary: 'Implement feature',
          status: { name: 'In Progress' },
          project: { key: 'AB' },
          updated: '2024-01-02T00:00:00.000Z',
        },
      },
      changelog: {
        id: '99',
        items: [{ field: 'status', toString: 'In Progress' }],
      },
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.ok).toBe(true);
    expect(json.action).toBe('task_moved');
    expect(json.state).toBe('in-progress');

    // The trigger policy should have fired because in-progress has on_enter.run_workflow: implement
    const runs = await listRuns(pool, { taskKey: createdTask!.key });
    expect(runs.length).toBeGreaterThan(0);
    expect(runs[0]!.workflow).toBe('implement');
  });

  // ---- comment_created with [agentboard] prefix → skipped ----
  it('comment_created with [agentboard] prefix is skipped (echo marker)', async () => {
    // Create task first
    await makeRequest({
      webhookEvent: 'jira:issue_created',
      issue: {
        id: '40001',
        key: 'AB-4',
        fields: {
          summary: 'Echo test',
          status: { name: 'Backlog' },
          project: { key: 'AB' },
          updated: '2024-01-01T00:00:00.000Z',
        },
      },
    });

    // Send echo comment
    const res = await makeRequest({
      webhookEvent: 'comment_created',
      issue: {
        id: '40001',
        key: 'AB-4',
        fields: {
          project: { key: 'AB' },
        },
      },
      comment: {
        id: '5001',
        author: { displayName: 'AgentBoard Bot' },
        body: {
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: '[agentboard] agent: Here is a question' }],
            },
          ],
        },
      },
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.ok).toBe(true);
    expect(json.action).toBe('skipped');
    expect(json.reason).toBe('echo_marker');
  });

  // ---- comment_created without echo marker → addComment ----
  it('comment_created without echo marker adds the comment', async () => {
    // Create task
    await makeRequest({
      webhookEvent: 'jira:issue_created',
      issue: {
        id: '50001',
        key: 'AB-5',
        fields: {
          summary: 'Comment test',
          status: { name: 'Backlog' },
          project: { key: 'AB' },
          updated: '2024-01-01T00:00:00.000Z',
        },
      },
    });

    // Real comment from a human
    const res = await makeRequest({
      webhookEvent: 'comment_created',
      issue: {
        id: '50001',
        key: 'AB-5',
        fields: {
          project: { key: 'AB' },
        },
      },
      comment: {
        id: '6001',
        author: { displayName: 'Alice' },
        body: {
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'Please clarify requirement X' }],
            },
          ],
        },
      },
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.ok).toBe(true);
    expect(json.action).toBe('comment_added');
  });

  // ---- Wrong secret → 401 ----
  it('returns 401 on wrong secret', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/webhooks/jira?secret=wrong',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        webhookEvent: 'jira:issue_created',
        issue: {
          id: 'bad-secret-1',
          key: 'AB-401',
          fields: {
            summary: 'Bad secret',
            project: { key: 'AB' },
            updated: '2024-01-01T00:00:00.000Z',
          },
        },
      }),
    });
    expect(res.statusCode).toBe(401);
  });

  // ---- Integration secret wins over legacy env ----
  it('uses the integration webhook secret when JIRA_WEBHOOK_SECRET is not set', async () => {
    const saved = process.env['JIRA_WEBHOOK_SECRET'];
    delete process.env['JIRA_WEBHOOK_SECRET'];
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/webhooks/jira?secret=test-secret',
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify({
          webhookEvent: 'jira:issue_created',
          issue: {
            id: 'env-free-1',
            key: 'AB-ENV',
            fields: {
              summary: 'Env-free integration secret',
              project: { key: 'AB' },
              updated: '2024-01-01T00:00:00.000Z',
            },
          },
        }),
      });
      expect(res.statusCode).toBe(200);
    } finally {
      if (saved !== undefined) process.env['JIRA_WEBHOOK_SECRET'] = saved;
    }
  });

  // ---- issue_updated creates task if previously unknown ----
  it('issue_updated with unknown task creates it before moving', async () => {
    const res = await makeRequest({
      webhookEvent: 'jira:issue_updated',
      issue: {
        id: '60001',
        key: 'AB-6',
        fields: {
          summary: 'Previously unknown task',
          status: { name: 'In Progress' },
          project: { key: 'AB' },
          updated: '2024-01-01T00:00:00.000Z',
        },
      },
      changelog: {
        id: '101',
        items: [{ field: 'status', toString: 'In Progress' }],
      },
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.ok).toBe(true);
    expect(json.action).toBe('task_moved');

    const task = await getTaskByExternal(pool, 'jira', 'AB-6');
    expect(task).not.toBeNull();
    expect(task!.state).toBe('in-progress');
  });

  it('falls back to legacy DSL jira adapter config when no project integration matches', async () => {
    await applyBoardConfig(pool, LEGACY_BOARD_YAML);

    const res = await makeRequest({
      webhookEvent: 'jira:issue_created',
      issue: {
        id: '70001',
        key: 'LEGACY-1',
        fields: {
          summary: 'Legacy Jira config task',
          status: { name: 'In Progress' },
          project: { key: 'LEGACY' },
          updated: '2024-01-01T00:00:00.000Z',
        },
      },
    });

    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).action).toBe('task_created');
    const task = await getTaskByExternal(pool, 'jira', 'LEGACY-1');
    expect(task).not.toBeNull();
    expect(task!.state).toBe('in-progress');
  });
});
