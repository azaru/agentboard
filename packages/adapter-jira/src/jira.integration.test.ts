import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import Fastify from 'fastify';
import type { FastifyInstance } from 'fastify';
import {
  getExternalWorkItemVerificationGate,
  addExternalComment,
  alignExternalWorkItemState,
  deleteExternalWorkItem,
  listExternalWorkItems,
  moveExternalWorkItem,
  moveExternalWorkItemByKey,
  recordExternalDelivery,
  recordExternalWorkEvent,
  resolveJiraProjectMappings,
  restoreExternalWorkItem,
  upsertExternalWorkItem,
  type WebhookRuntime,
} from '@agentboard/core';
import {
  createPool,
  createProject,
  createProjectIntegration,
  getProjectIntegrationCredentials,
  getTaskByExternal,
  listEnabledProjectIntegrationsByProvider,
  listRuns,
  migrate,
  shouldSkipIntegrationTests,
  withTransaction,
  type Db,
} from '@agentboard/core/infra';
import type pg from 'pg';
import { jiraAdapter } from './index.js';

const DB_URL = process.env['DATABASE_URL'];

function createWebhookRuntime(pool: pg.Pool, db: Db = pool): WebhookRuntime {
  return {
    transaction: operation => withTransaction(pool, tx => operation(createWebhookRuntime(pool, tx))),
    credentials: {
      get: integrationId => getProjectIntegrationCredentials(db, integrationId),
    },
    deliveries: {
      record: (provider, deliveryId) => recordExternalDelivery(db, provider, deliveryId),
    },
    integrations: {
      listEnabledByProvider: provider => listEnabledProjectIntegrationsByProvider(db, provider),
    },
    workItems: {
      upsert: input => upsertExternalWorkItem(db, input),
      move: input => moveExternalWorkItem(db, input),
      moveByKey: input => moveExternalWorkItemByKey(db, input),
      verificationGate: input => getExternalWorkItemVerificationGate(db, input),
      alignState: input => alignExternalWorkItemState(db, input),
      restore: input => restoreExternalWorkItem(db, input),
      delete: input => deleteExternalWorkItem(db, input),
      list: input => listExternalWorkItems(db, input),
      recordEvent: input => recordExternalWorkEvent(db, input),
    },
    comments: {
      addExternal: input => addExternalComment(db, input),
    },
    jiraProjectMappings: {
      resolveProjectMappings: projectKey => resolveJiraProjectMappings(db, projectKey),
    },
  };
}

describe.skipIf(shouldSkipIntegrationTests())('jira adapter integration', () => {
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
    // Clean up state for this project
    await pool.query(`DELETE FROM processed_webhooks WHERE provider = 'jira'`);
    const tasksOfProject = `SELECT t.id FROM tasks t JOIN projects p ON p.id = t.project_id WHERE p.slug = 'jira-test-project'`;
    await pool.query(`DELETE FROM runs WHERE task_id IN (${tasksOfProject})`);
    await pool.query(`DELETE FROM comments WHERE task_id IN (${tasksOfProject})`);
    await pool.query(`DELETE FROM context_docs WHERE task_id IN (${tasksOfProject})`);
    await pool.query(`DELETE FROM events WHERE project_id IN (SELECT id FROM projects WHERE slug = 'jira-test-project')`);
    await pool.query(`DELETE FROM tasks WHERE project_id IN (SELECT id FROM projects WHERE slug = 'jira-test-project')`);
    await pool.query(`DELETE FROM projects WHERE slug = 'jira-test-project'`);
    const project = await createProject(pool, {
      name: 'Jira Test Project',
      slug: 'jira-test-project',
      config: {
        name: 'jira-test-project',
        initialState: 'backlog',
        doneState: 'done',
        states: {
          backlog: { transitions: ['in-progress', 'done'] },
          'in-progress': {
            onEnter: {
              runWorkflow: 'implement',
            },
            transitions: ['done', 'backlog'],
          },
          done: {},
        },
      },
    });
    await createProjectIntegration(pool, project.id, {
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
    const webhook = jiraAdapter.capabilities.webhooks!;
    app.post(webhook.path, async (request, reply) => {
      const response = await webhook.handle({
        request: {
          body: request.body,
          headers: request.headers as Record<string, string | string[] | undefined>,
          query: request.query as Record<string, string | string[] | undefined>,
        },
        runtime: createWebhookRuntime(pool),
      });
      return reply.code(response.status ?? 200).send(response.body);
    });
    await app.ready();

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

  // ---- status change creates a trigger run ----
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
    const runs = await listRuns(pool, { projectId: createdTask!.projectId, taskKey: createdTask!.key });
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

  // ---- Project integration secret ----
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

  it('ignores webhooks when no project integration matches', async () => {
    const res = await makeRequest({
      webhookEvent: 'jira:issue_created',
      issue: {
        id: '70001',
        key: 'UNMAPPED-1',
        fields: {
          summary: 'Unmapped Jira project task',
          status: { name: 'In Progress' },
          project: { key: 'UNMAPPED' },
          updated: '2024-01-01T00:00:00.000Z',
        },
      },
    });

    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ ok: true, action: 'ignored', reason: 'no_project' });
    const task = await getTaskByExternal(pool, 'jira', 'UNMAPPED-1');
    expect(task).toBeNull();
  });
});
