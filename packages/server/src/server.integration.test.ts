import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildServer } from './app.js';
import {
  createPool,
  migrate,
  createApiKey,
  applyBoardConfig,
} from '@agentboard/core';
import type { Pool } from 'pg';

const DB_URL = process.env['DATABASE_URL'];

describe.skipIf(!DB_URL)('server integration', () => {
  let pool: Pool;
  let adminToken: string;
  let workerToken: string;
  let adapterToken: string;
  let app: Awaited<ReturnType<typeof buildServer>>;

  const BOARD_YAML = `
name: test-board
initial_state: todo
done_state: done
states:
  todo: {}
  in-progress:
    transitions: [done]
  done: {}
`;

  beforeAll(async () => {
    pool = createPool(DB_URL);
    await migrate(DB_URL);
    app = await buildServer({ pool });
    await app.ready();

    // Clean slate for api_keys used in tests
    await pool.query("DELETE FROM api_keys WHERE name LIKE 'test-%'");

    const admin = await createApiKey(pool, 'test-admin', 'admin');
    adminToken = admin.token;

    const worker = await createApiKey(pool, 'test-worker', 'worker');
    workerToken = worker.token;

    const adapter = await createApiKey(pool, 'test-adapter', 'adapter');
    adapterToken = adapter.token;

    // Clean up any leftover data from previous test runs that may conflict
    await pool.query(`DELETE FROM runs WHERE task_id IN (SELECT id FROM tasks WHERE board_id IN (SELECT id FROM boards WHERE name = 'test-board'))`);
    await pool.query(`DELETE FROM comments WHERE task_id IN (SELECT id FROM tasks WHERE board_id IN (SELECT id FROM boards WHERE name = 'test-board'))`);
    await pool.query(`DELETE FROM context_docs WHERE task_id IN (SELECT id FROM tasks WHERE board_id IN (SELECT id FROM boards WHERE name = 'test-board'))`);
    await pool.query(`DELETE FROM events WHERE board_id IN (SELECT id FROM boards WHERE name = 'test-board')`);
    await pool.query(`DELETE FROM tasks WHERE board_id IN (SELECT id FROM boards WHERE name = 'test-board')`);
    await pool.query(`DELETE FROM boards WHERE name = 'test-board'`);
    await pool.query(`DELETE FROM runs WHERE task_id IN (SELECT id FROM tasks WHERE board_id IN (SELECT id FROM boards WHERE name = 'trigger-test-board'))`);
    await pool.query(`DELETE FROM events WHERE board_id IN (SELECT id FROM boards WHERE name = 'trigger-test-board')`);
    await pool.query(`DELETE FROM tasks WHERE board_id IN (SELECT id FROM boards WHERE name = 'trigger-test-board')`);
    await pool.query(`DELETE FROM boards WHERE name = 'trigger-test-board'`);

    // Apply a test board
    await applyBoardConfig(pool, BOARD_YAML);
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  // ---- Health ----
  it('GET /health returns ok without auth', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ ok: true });
  });

  // ---- Auth ----
  it('returns 401 when no token', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/tasks' });
    expect(res.statusCode).toBe(401);
    const body = JSON.parse(res.body);
    expect(body.error.code).toBe('unauthorized');
  });

  it('returns 401 for invalid token', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/tasks',
      headers: { authorization: 'Bearer not-a-real-token' },
    });
    expect(res.statusCode).toBe(401);
    expect(JSON.parse(res.body).error.code).toBe('unauthorized');
  });

  it('returns 403 when adapter tries admin-only route', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/boards/apply',
      headers: { authorization: `Bearer ${adapterToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ yaml: BOARD_YAML }),
    });
    expect(res.statusCode).toBe(403);
    expect(JSON.parse(res.body).error.code).toBe('forbidden');
  });

  // ---- Boards ----
  it('GET /v1/boards returns array', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/boards',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(res.statusCode).toBe(200);
    expect(Array.isArray(JSON.parse(res.body))).toBe(true);
  });

  it('GET /v1/boards/test-board returns the board', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/boards/test-board',
      headers: { authorization: `Bearer ${workerToken}` },
    });
    expect(res.statusCode).toBe(200);
    const board = JSON.parse(res.body);
    expect(board.name).toBe('test-board');
  });

  it('GET /v1/boards/nonexistent returns 404', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/boards/nonexistent',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(res.statusCode).toBe(404);
  });

  // ---- Task CRUD ----
  let taskKey: string;

  it('POST /v1/tasks creates a task', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/tasks',
      headers: { authorization: `Bearer ${adapterToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ board: 'test-board', title: 'Test task' }),
    });
    expect(res.statusCode).toBe(201);
    const task = JSON.parse(res.body);
    expect(task.key).toMatch(/^TEST-\d+$/);
    expect(task.state).toBe('todo');
    taskKey = task.key;
  });

  it('worker cannot POST /v1/tasks (forbidden)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/tasks',
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ board: 'test-board', title: 'should fail' }),
    });
    expect(res.statusCode).toBe(403);
  });

  it('GET /v1/tasks returns list', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/tasks?board=test-board',
      headers: { authorization: `Bearer ${workerToken}` },
    });
    expect(res.statusCode).toBe(200);
    expect(Array.isArray(JSON.parse(res.body))).toBe(true);
  });

  it('GET /v1/tasks/:key returns task detail', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/v1/tasks/${taskKey}`,
      headers: { authorization: `Bearer ${workerToken}` },
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.key).toBe(taskKey);
    expect(Array.isArray(body.context)).toBe(true);
    expect(Array.isArray(body.runs)).toBe(true);
  });

  // ---- Move ----
  it('POST /v1/tasks/:key/move moves the task', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/v1/tasks/${taskKey}/move`,
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ to: 'in-progress' }),
    });
    expect(res.statusCode).toBe(200);
    const task = JSON.parse(res.body);
    expect(task.state).toBe('in-progress');
  });

  it('POST /v1/tasks/:key/move with invalid transition returns 422', async () => {
    // in-progress -> todo is not in the allowed transitions
    const res = await app.inject({
      method: 'POST',
      url: `/v1/tasks/${taskKey}/move`,
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ to: 'todo' }),
    });
    expect(res.statusCode).toBe(422);
    const body = JSON.parse(res.body);
    expect(body.error.code).toBe('invalid_transition');
  });

  // ---- Dedup: double move fires only one run ----
  it('double webhook-like move does not create duplicate runs', async () => {
    // Move to done (the board's done_state)
    const res1 = await app.inject({
      method: 'POST',
      url: `/v1/tasks/${taskKey}/move`,
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ to: 'done' }),
    });
    expect(res1.statusCode).toBe(200);

    // Moving to the same state again should fail with invalid_transition (already there)
    const res2 = await app.inject({
      method: 'POST',
      url: `/v1/tasks/${taskKey}/move`,
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ to: 'done' }),
    });
    // Already at done -> should 422 invalid transition or 200 if allowed
    // Either way, the runs table should not have duplicates
    const runsRes = await app.inject({
      method: 'GET',
      url: `/v1/runs?task=${taskKey}`,
      headers: { authorization: `Bearer ${workerToken}` },
    });
    expect(runsRes.statusCode).toBe(200);
    const runs: Array<{ dedupKey: string }> = JSON.parse(runsRes.body);
    const keys = runs.map((r) => r.dedupKey).filter(Boolean);
    const unique = new Set(keys);
    expect(unique.size).toBe(keys.length); // no duplicate dedup keys
  });

  // ---- Claim / release ----
  it('POST /v1/tasks/:key/claim and release', async () => {
    // Create a fresh task for this test
    const createRes = await app.inject({
      method: 'POST',
      url: '/v1/tasks',
      headers: { authorization: `Bearer ${adapterToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ board: 'test-board', title: 'Claim test' }),
    });
    const freshKey: string = JSON.parse(createRes.body).key;

    const claimRes = await app.inject({
      method: 'POST',
      url: `/v1/tasks/${freshKey}/claim`,
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ worker: 'worker-1' }),
    });
    expect(claimRes.statusCode).toBe(200);
    expect(JSON.parse(claimRes.body).claimedBy).toBe('worker-1');

    // Another worker cannot claim
    const conflictRes = await app.inject({
      method: 'POST',
      url: `/v1/tasks/${freshKey}/claim`,
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ worker: 'worker-2' }),
    });
    expect(conflictRes.statusCode).toBe(409);
    expect(JSON.parse(conflictRes.body).error.code).toBe('conflict');

    // Release
    const releaseRes = await app.inject({
      method: 'POST',
      url: `/v1/tasks/${freshKey}/release`,
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ worker: 'worker-1' }),
    });
    expect(releaseRes.statusCode).toBe(200);
    expect(JSON.parse(releaseRes.body).claimedBy).toBeNull();
  });

  // ---- claim-next queue ----
  it('POST /v1/queues/:state/next returns 204 when empty', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/queues/nonexistent-state/next',
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ board: 'test-board', worker: 'worker-1' }),
    });
    expect(res.statusCode).toBe(204);
  });

  it('POST /v1/queues/:state/next returns 200 with task when available', async () => {
    // Create a fresh task in todo state
    const createRes = await app.inject({
      method: 'POST',
      url: '/v1/tasks',
      headers: { authorization: `Bearer ${adapterToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ board: 'test-board', title: 'Queue test task' }),
    });
    expect(createRes.statusCode).toBe(201);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/queues/todo/next',
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ board: 'test-board', worker: 'queue-worker' }),
    });
    expect(res.statusCode).toBe(200);
    const task = JSON.parse(res.body);
    expect(task.state).toBe('todo');
    expect(task.claimedBy).toBe('queue-worker');
  });

  // ---- Comments ----
  it('POST /v1/tasks/:key/comments and GET comments', async () => {
    // Create fresh task
    const createRes = await app.inject({
      method: 'POST',
      url: '/v1/tasks',
      headers: { authorization: `Bearer ${adapterToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ board: 'test-board', title: 'Comment test' }),
    });
    const cKey: string = JSON.parse(createRes.body).key;

    const postRes = await app.inject({
      method: 'POST',
      url: `/v1/tasks/${cKey}/comments`,
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ author: 'alice', body: 'hello world' }),
    });
    expect(postRes.statusCode).toBe(201);
    const comment = JSON.parse(postRes.body);
    expect(comment.body).toBe('hello world');

    const listRes = await app.inject({
      method: 'GET',
      url: `/v1/tasks/${cKey}/comments`,
      headers: { authorization: `Bearer ${workerToken}` },
    });
    expect(listRes.statusCode).toBe(200);
    expect(JSON.parse(listRes.body)).toHaveLength(1);
  });

  // ---- Context ----
  it('POST /v1/tasks/:key/context and GET context', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/v1/tasks',
      headers: { authorization: `Bearer ${adapterToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ board: 'test-board', title: 'Context test' }),
    });
    const cKey: string = JSON.parse(createRes.body).key;

    const postRes = await app.inject({
      method: 'POST',
      url: `/v1/tasks/${cKey}/context`,
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ name: 'spec', content: '# Spec', created_by: 'agent' }),
    });
    expect(postRes.statusCode).toBe(201);
    expect(JSON.parse(postRes.body).version).toBe(1);

    const getRes = await app.inject({
      method: 'GET',
      url: `/v1/tasks/${cKey}/context`,
      headers: { authorization: `Bearer ${workerToken}` },
    });
    expect(getRes.statusCode).toBe(200);
    const { docs } = JSON.parse(getRes.body);
    expect(docs).toHaveLength(1);
    expect(docs[0].name).toBe('spec');
  });

  // ---- Runs ----
  it('POST /v1/tasks/:key/runs creates a run', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/v1/tasks',
      headers: { authorization: `Bearer ${adapterToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ board: 'test-board', title: 'Run test task' }),
    });
    const rKey: string = JSON.parse(createRes.body).key;

    const runRes = await app.inject({
      method: 'POST',
      url: `/v1/tasks/${rKey}/runs`,
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ workflow: 'implement' }),
    });
    expect(runRes.statusCode).toBe(201);
    const run = JSON.parse(runRes.body);
    expect(run.status).toBe('pending');
    expect(run.workflow).toBe('implement');

    // start run
    const startRes = await app.inject({
      method: 'POST',
      url: `/v1/runs/${run.id}/start`,
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ worker: 'agent-1' }),
    });
    expect(startRes.statusCode).toBe(200);
    expect(JSON.parse(startRes.body).status).toBe('running');

    // finish run
    const finishRes = await app.inject({
      method: 'POST',
      url: `/v1/runs/${run.id}/finish`,
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ status: 'succeeded', output: { pr: 42 } }),
    });
    expect(finishRes.statusCode).toBe(200);
    expect(JSON.parse(finishRes.body).status).toBe('succeeded');
  });

  // ---- Events JSON ----
  it('GET /v1/events returns array', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/events',
      headers: { authorization: `Bearer ${workerToken}` },
    });
    expect(res.statusCode).toBe(200);
    expect(Array.isArray(JSON.parse(res.body))).toBe(true);
  });

  // ---- SSE route smoke test ----
  it('GET /v1/events/stream route exists (smoke)', async () => {
    // inject doesn't support streaming; just verify the route is registered
    // We can't easily test SSE with inject, but we verify the route isn't 404
    // Use a token in the query param (SSE style)
    const res = await app.inject({
      method: 'GET',
      url: `/v1/events/stream?token=${workerToken}`,
    });
    // The SSE route should respond with 200 + text/event-stream content type
    // inject may not stream fully, but the status should be 200 not 404
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/event-stream');
  });

  // ---- POST /v1/tasks/:key/move fires a run (trigger policy) ----
  it('moving a task with on_enter.run_workflow creates a pending run', async () => {
    // Apply a board that has a workflow trigger
    const triggerBoard = `
name: trigger-test-board
initial_state: todo
done_state: done
states:
  todo: {}
  in-progress:
    on_enter:
      run_workflow: auto-implement
  done: {}
`;
    await app.inject({
      method: 'POST',
      url: '/v1/boards/apply',
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ yaml: triggerBoard }),
    });

    const createRes = await app.inject({
      method: 'POST',
      url: '/v1/tasks',
      headers: { authorization: `Bearer ${adapterToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ board: 'trigger-test-board', title: 'Trigger test' }),
    });
    const tKey: string = JSON.parse(createRes.body).key;

    await app.inject({
      method: 'POST',
      url: `/v1/tasks/${tKey}/move`,
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ to: 'in-progress' }),
    });

    const runsRes = await app.inject({
      method: 'GET',
      url: `/v1/runs?task=${tKey}`,
      headers: { authorization: `Bearer ${workerToken}` },
    });
    expect(runsRes.statusCode).toBe(200);
    const runs: Array<{ workflow: string; status: string }> = JSON.parse(runsRes.body);
    const autoRun = runs.find((r) => r.workflow === 'auto-implement');
    expect(autoRun).toBeDefined();
    expect(autoRun?.status).toBe('pending');
  });
});
