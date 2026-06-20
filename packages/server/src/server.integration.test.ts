import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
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
    process.env['AGENTBOARD_CREDENTIALS_KEY'] = '0123456789abcdef0123456789abcdef';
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
    await pool.query(`DELETE FROM runs WHERE task_id IN (SELECT id FROM tasks WHERE board_id IN (SELECT id FROM boards WHERE name = 'api-saas-project'))`);
    await pool.query(`DELETE FROM comments WHERE task_id IN (SELECT id FROM tasks WHERE board_id IN (SELECT id FROM boards WHERE name = 'api-saas-project'))`);
    await pool.query(`DELETE FROM context_docs WHERE task_id IN (SELECT id FROM tasks WHERE board_id IN (SELECT id FROM boards WHERE name = 'api-saas-project'))`);
    await pool.query(`DELETE FROM events WHERE board_id IN (SELECT id FROM boards WHERE name = 'api-saas-project')`);
    await pool.query(`DELETE FROM tasks WHERE board_id IN (SELECT id FROM boards WHERE name = 'api-saas-project')`);
    await pool.query(`DELETE FROM boards WHERE name = 'api-saas-project'`);
    await pool.query(`DELETE FROM runs WHERE task_id IN (SELECT id FROM tasks WHERE board_id IN (SELECT id FROM boards WHERE name = 'trigger-test-board'))`);
    await pool.query(`DELETE FROM events WHERE board_id IN (SELECT id FROM boards WHERE name = 'trigger-test-board')`);
    await pool.query(`DELETE FROM tasks WHERE board_id IN (SELECT id FROM boards WHERE name = 'trigger-test-board')`);
    await pool.query(`DELETE FROM boards WHERE name = 'trigger-test-board'`);

    // Apply a test board
    await applyBoardConfig(pool, BOARD_YAML);
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // ---- Health ----
  it('GET /health returns ok without auth', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ ok: true });
  });

  it('GET /ui redirects to /ui/', async () => {
    const res = await app.inject({ method: 'GET', url: '/ui' });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/ui/');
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

  // ---- Projects ----
  let projectId: string;
  let integrationId: string;

  it('GET /v1/project-templates returns built-in templates', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/project-templates',
      headers: { authorization: `Bearer ${workerToken}` },
    });
    expect(res.statusCode).toBe(200);
    const templates = JSON.parse(res.body);
    expect(templates.some((template: { key: string }) => template.key === 'software-team')).toBe(true);
  });

  it('POST /v1/projects creates a project with integrations atomically', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/projects',
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({
        name: 'API SaaS Project',
        templateKey: 'software-team',
        integrations: [
          {
            provider: 'jira',
            config: { projectKey: 'AB', statusMap: { Backlog: 'intake' } },
            credentials: {
              baseUrl: 'https://jira.example.test',
              email: 'agent@example.test',
              apiToken: 'jira-token',
              webhookSecret: 'jira-secret',
            },
          },
          {
            provider: 'github_prs',
            name: 'github',
            config: { repository: 'acme/app', stateMap: { open: 'in-progress', merged: 'done' } },
          },
        ],
      }),
    });

    expect(res.statusCode).toBe(201);
    const body = JSON.parse(res.body);
    expect(body.project.name).toBe('API SaaS Project');
    expect(body.project.slug).toBe('api-saas-project');
    expect(body.project.boardName).toBe('api-saas-project');
    expect(body.project.config.initialState).toBe('intake');
    expect(body.integrations).toHaveLength(2);
    const jiraIntegration = body.integrations.find((integration: { provider: string }) => integration.provider === 'jira');
    expect(jiraIntegration.hasCredentials).toBe(true);
    expect(jiraIntegration.credentials).toBeUndefined();
    projectId = body.project.id;
    integrationId = jiraIntegration.id;
  });

  it('GET /v1/projects lists project-first resources', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects',
      headers: { authorization: `Bearer ${adapterToken}` },
    });
    expect(res.statusCode).toBe(200);
    const projects = JSON.parse(res.body);
    expect(projects.some((project: { slug: string }) => project.slug === 'api-saas-project')).toBe(true);
    expect(projects.some((project: { boardName: string }) => project.boardName === 'test-board')).toBe(true);
  });

  it('GET/PATCH project integrations works for Jira and GitHub PR adapters', async () => {
    const listRes = await app.inject({
      method: 'GET',
      url: `/v1/projects/${projectId}/integrations`,
      headers: { authorization: `Bearer ${workerToken}` },
    });
    expect(listRes.statusCode).toBe(200);
    const integrations = JSON.parse(listRes.body);
    expect(integrations.map((integration: { provider: string }) => integration.provider).sort()).toEqual(['github_prs', 'jira']);
    const jira = integrations.find((integration: { provider: string }) => integration.provider === 'jira');
    expect(jira.hasCredentials).toBe(true);
    expect(jira.credentials).toBeUndefined();

    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/v1/projects/${projectId}/integrations/${integrationId}`,
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({
        enabled: false,
        config: { projectKey: 'AB', statusMap: { Done: 'done' } },
        credentials: { webhookSecret: 'new-secret' },
      }),
    });
    expect(patchRes.statusCode).toBe(200);
    const patched = JSON.parse(patchRes.body);
    expect(patched.enabled).toBe(false);
    expect(patched.config).toEqual({ projectKey: 'AB', statusMap: { Done: 'done' } });
    expect(patched.hasCredentials).toBe(true);
    expect(patched.credentials).toBeUndefined();
  });

  it('POST project integration can discover Jira project metadata and statuses', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const href = String(url);
      if (href.endsWith('/rest/api/3/project/AB')) {
        return new Response(JSON.stringify({
          id: '10000',
          key: 'AB',
          name: 'AgentBoard',
          self: 'https://jira.example.test/rest/api/3/project/AB',
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (href.endsWith('/rest/api/3/project/AB/statuses')) {
        return new Response(JSON.stringify([
          { statuses: [{ name: 'Backlog' }, { name: 'In Progress' }] },
          { statuses: [{ name: 'Done' }] },
        ]), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    });

    const res = await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectId}/integrations`,
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({
        provider: 'jira',
        name: 'jira-discovered',
        discover: true,
        config: { projectKey: 'AB' },
        credentials: {
          baseUrl: 'https://jira.example.test',
          email: 'agent@example.test',
          apiToken: 'jira-token',
          webhookSecret: 'jira-secret',
        },
      }),
    });

    expect(res.statusCode).toBe(201);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const integration = JSON.parse(res.body);
    expect(integration.config.project).toEqual({
      id: '10000',
      key: 'AB',
      name: 'AgentBoard',
      self: 'https://jira.example.test/rest/api/3/project/AB',
    });
    expect(integration.config.availableStatuses).toEqual(['Backlog', 'In Progress', 'Done']);
    expect(integration.config.statusMap).toEqual({});
    expect(integration.credentials).toBeUndefined();
    expect(integration.hasCredentials).toBe(true);
  });

  it('POST project integration can discover GitHub repository metadata', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const href = String(url);
      if (href.endsWith('/repos/acme/api')) {
        return new Response(JSON.stringify({
          name: 'api',
          html_url: 'https://github.com/acme/api',
          description: 'Main backend service',
          default_branch: 'main',
          private: true,
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    });

    const res = await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectId}/integrations`,
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({
        provider: 'github_prs',
        name: 'github-discovered',
        discover: true,
        config: {
          repositories: [{ repository: 'acme/api' }],
        },
        credentials: {
          token: 'github-token',
          webhookSecret: 'github-secret',
        },
      }),
    });

    expect(res.statusCode).toBe(201);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const integration = JSON.parse(res.body);
    expect(integration.config.repositories).toEqual([
      {
        repository: 'acme/api',
        title: 'api',
        url: 'https://github.com/acme/api',
        description: 'Main backend service',
        defaultBranch: 'main',
        private: true,
        stateMap: {},
      },
    ]);
    expect(integration.credentials).toBeUndefined();
    expect(integration.hasCredentials).toBe(true);
  });

  it('syncs Confluence docs, adds them to work-items, and queues publication from artifacts', async () => {
    const calls: string[] = [];
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const href = String(url);
      calls.push(`${init?.method ?? 'GET'} ${href}`);
      if (href.includes('/wiki/api/v2/spaces')) {
        return new Response(JSON.stringify({
          results: [{ id: 'space-1', key: 'ENG', name: 'Engineering', homepageId: 'home-1' }],
          _links: {},
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (href.includes('/wiki/api/v2/pages?')) {
        return new Response(JSON.stringify({
          results: [{ id: 'page-1', title: 'Remote worker docs', version: { number: 2, createdAt: '2026-06-01T00:00:00.000Z' } }],
          _links: {},
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (href.includes('/wiki/api/v2/pages/page-1')) {
        return new Response(JSON.stringify({
          id: 'page-1',
          title: 'Remote worker docs',
          spaceId: 'space-1',
          version: { number: 2, createdAt: '2026-06-01T00:00:00.000Z' },
          body: { storage: { value: '<h1>Remote workers</h1><p>Workers consume work-item payloads.</p>' } },
          labels: { results: [{ name: 'agentboard' }] },
          _links: { webui: '/wiki/spaces/ENG/pages/page-1' },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (href.endsWith('/wiki/api/v2/pages') && init?.method === 'POST') {
        return new Response(JSON.stringify({
          id: 'published-1',
          title: 'APIS refined spec',
          spaceId: 'space-1',
          version: { number: 1, createdAt: '2026-06-01T00:00:00.000Z' },
          _links: { webui: '/wiki/spaces/ENG/pages/published-1' },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({ error: href }), { status: 404, headers: { 'content-type': 'application/json' } });
    });

    const createIntegrationRes = await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectId}/integrations`,
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({
        provider: 'confluence',
        name: 'confluence-docs',
        discover: true,
        config: {
          spaces: ['ENG'],
          labels: ['agentboard'],
          publish: {
            spaceKey: 'ENG',
            labels: ['agentboard'],
            artifacts: {
              'refined-spec.md': {
                titleTemplate: '{taskKey} refined spec',
                publishKeyTemplate: 'task:{taskKey}:refined-spec',
              },
            },
          },
        },
        credentials: {
          baseUrl: 'https://docs.example.atlassian.net',
          email: 'agent@example.test',
          apiToken: 'confluence-token',
        },
      }),
    });
    expect(createIntegrationRes.statusCode).toBe(201);
    const integration = JSON.parse(createIntegrationRes.body);
    expect(integration.provider).toBe('confluence');
    expect(integration.config.spaces[0].key).toBe('ENG');
    expect(integration.credentials).toBeUndefined();

    const syncRes = await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectId}/integrations/${integration.id}/sync`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(syncRes.statusCode).toBe(200);
    const sync = JSON.parse(syncRes.body);
    expect(sync.provider).toBe('confluence');
    expect(sync.scanned).toBe(1);
    expect(sync.upserted).toBe(1);

    const docsRes = await app.inject({
      method: 'GET',
      url: `/v1/projects/${projectId}/documentation?query=work-item&limit=3`,
      headers: { authorization: `Bearer ${workerToken}` },
    });
    expect(docsRes.statusCode).toBe(200);
    const docs = JSON.parse(docsRes.body);
    expect(docs[0].title).toBe('Remote worker docs');

    const taskRes = await app.inject({
      method: 'POST',
      url: '/v1/tasks',
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({
        board: 'api-saas-project',
        title: 'API docs task',
        description: 'Workers need work-item documentation.',
      }),
    });
    const taskKey: string = JSON.parse(taskRes.body).key;

    const runRes = await app.inject({
      method: 'POST',
      url: `/v1/tasks/${taskKey}/runs`,
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({
        workflow: 'clarify',
        workflow_config: { context_sources: ['board.docs'], output_artifact: 'refined-spec.md' },
      }),
    });
    const run = JSON.parse(runRes.body);

    const workItemRes = await app.inject({
      method: 'GET',
      url: `/v1/runs/${run.id}/work-item`,
      headers: { authorization: `Bearer ${workerToken}` },
    });
    expect(workItemRes.statusCode).toBe(200);
    const workItem = JSON.parse(workItemRes.body);
    expect(workItem.documentation.some((doc: { title: string }) => doc.title === 'Remote worker docs')).toBe(true);

    const startRes = await app.inject({
      method: 'POST',
      url: `/v1/runs/${run.id}/start`,
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ worker: 'doc-worker' }),
    });
    expect(startRes.statusCode).toBe(200);

    const finishRes = await app.inject({
      method: 'POST',
      url: `/v1/runs/${run.id}/finish`,
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({
        worker: 'doc-worker',
        status: 'succeeded',
        artifacts: [{ name: 'refined-spec.md', content: '# Refined spec\n\nUse the work-item API.' }],
      }),
    });
    expect(finishRes.statusCode).toBe(200);

    await new Promise(resolve => setTimeout(resolve, 25));
    const jobRes = await pool.query<{ status: string; publish_key: string }>(
      `SELECT status, publish_key
       FROM documentation_publish_jobs
       WHERE run_id = $1
       ORDER BY created_at DESC
       LIMIT 1`,
      [run.id]
    );
    expect(jobRes.rows[0]?.publish_key).toBe(`task:${taskKey}:refined-spec`);
    expect(['pending', 'running', 'succeeded']).toContain(jobRes.rows[0]?.status);
    expect(fetchMock).toHaveBeenCalled();
    expect(calls.some(call => call.includes('/wiki/api/v2/pages'))).toBe(true);
  });

  it('worker cannot POST /v1/projects', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/projects',
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ name: 'Forbidden Project' }),
    });
    expect(res.statusCode).toBe(403);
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
      payload: JSON.stringify({ worker: 'agent-1', status: 'succeeded', output: { pr: 42 } }),
    });
    expect(finishRes.statusCode).toBe(200);
    expect(JSON.parse(finishRes.body).status).toBe('succeeded');
  });

  it('POST /v1/runs/:id/finish requires and validates worker ownership', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/v1/tasks',
      headers: { authorization: `Bearer ${adapterToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ board: 'test-board', title: 'Run ownership task' }),
    });
    const rKey: string = JSON.parse(createRes.body).key;

    const runRes = await app.inject({
      method: 'POST',
      url: `/v1/tasks/${rKey}/runs`,
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ workflow: 'implement' }),
    });
    const run = JSON.parse(runRes.body);

    const missingWorkerRes = await app.inject({
      method: 'POST',
      url: `/v1/runs/${run.id}/finish`,
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ status: 'succeeded' }),
    });
    expect(missingWorkerRes.statusCode).toBe(400);

    await app.inject({
      method: 'POST',
      url: `/v1/runs/${run.id}/start`,
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ worker: 'owner-worker' }),
    });

    const wrongWorkerRes = await app.inject({
      method: 'POST',
      url: `/v1/runs/${run.id}/finish`,
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ worker: 'other-worker', status: 'succeeded' }),
    });
    expect(wrongWorkerRes.statusCode).toBe(409);

    const correctWorkerRes = await app.inject({
      method: 'POST',
      url: `/v1/runs/${run.id}/finish`,
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ worker: 'owner-worker', status: 'succeeded' }),
    });
    expect(correctWorkerRes.statusCode).toBe(200);
  });

  it('returns camelCase board, task, run, and event response fields', async () => {
    const boardRes = await app.inject({
      method: 'GET',
      url: '/v1/boards/test-board',
      headers: { authorization: `Bearer ${workerToken}` },
    });
    const board = JSON.parse(boardRes.body);
    expect(board.configYaml).toBeDefined();
    expect(board.config.initialState).toBe('todo');
    expect(board.config.doneState).toBe('done');
    expect(board.config_yaml).toBeUndefined();
    expect(board.config.initial_state).toBeUndefined();

    const createRes = await app.inject({
      method: 'POST',
      url: '/v1/tasks',
      headers: { authorization: `Bearer ${adapterToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ board: 'test-board', title: 'Camel case task' }),
    });
    const key: string = JSON.parse(createRes.body).key;

    await app.inject({
      method: 'POST',
      url: `/v1/tasks/${key}/claim`,
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ worker: 'camel-worker' }),
    });

    const tasksRes = await app.inject({
      method: 'GET',
      url: '/v1/tasks?board=test-board',
      headers: { authorization: `Bearer ${workerToken}` },
    });
    const task = JSON.parse(tasksRes.body).find((t: { key: string }) => t.key === key);
    expect(task.claimedBy).toBe('camel-worker');
    expect(task.leaseExpiresAt).toBeTruthy();
    expect(task.claimed_by).toBeUndefined();

    const runRes = await app.inject({
      method: 'POST',
      url: `/v1/tasks/${key}/runs`,
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ workflow: 'implement', workflow_config: { check: true } }),
    });
    const run = JSON.parse(runRes.body);

    const runsRes = await app.inject({
      method: 'GET',
      url: `/v1/runs?task=${key}`,
      headers: { authorization: `Bearer ${workerToken}` },
    });
    const listedRun = JSON.parse(runsRes.body).find((r: { id: string }) => r.id === run.id);
    expect(listedRun.task.key).toBe(key);
    expect(listedRun.workflowConfig).toEqual({ check: true });
    expect(listedRun.startedAt).toBeNull();
    expect(listedRun.task_key).toBeUndefined();
    expect(listedRun.workflow_config).toBeUndefined();

    const eventsRes = await app.inject({
      method: 'GET',
      url: '/v1/events',
      headers: { authorization: `Bearer ${workerToken}` },
    });
    const event = JSON.parse(eventsRes.body)[0];
    expect(event.occurredAt).toBeDefined();
    expect(event.occurred_at).toBeUndefined();
  });

  it('lists adapter providers and capabilities', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/adapter-providers',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(res.statusCode).toBe(200);
    const providers: Array<{ provider: string; capabilities: string[]; supportsProjectIntegration: boolean }> =
      JSON.parse(res.body);
    expect(providers.find(provider => provider.provider === 'jira')?.capabilities).toContain('workItems');
    expect(providers.find(provider => provider.provider === 'confluence')?.capabilities).toContain('documentation');
    expect(providers.find(provider => provider.provider === 'polling-worker')).toMatchObject({
      supportsProjectIntegration: false,
    });
  });

  it('supports API-first work-items, finish artifacts/comments, and scoped worker polling', async () => {
    const scoped = await createApiKey(pool, 'test-scoped-clarify-worker', 'worker', {
      projectId,
      capabilities: ['clarify'],
    });

    const taskRes = await app.inject({
      method: 'POST',
      url: '/v1/tasks',
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({
        board: 'api-saas-project',
        title: 'Clarify remote worker contract',
        description: 'Need a remote worker API contract.',
      }),
    });
    expect(taskRes.statusCode).toBe(201);
    const taskKey: string = JSON.parse(taskRes.body).key;

    const contextRes = await app.inject({
      method: 'POST',
      url: `/v1/tasks/${taskKey}/context`,
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({
        name: 'existing-notes.md',
        content: 'Existing context',
        created_by: 'tester',
      }),
    });
    expect(contextRes.statusCode).toBe(201);

    const commentRes = await app.inject({
      method: 'POST',
      url: `/v1/tasks/${taskKey}/comments`,
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ author: 'tester', body: 'Initial conversation' }),
    });
    expect(commentRes.statusCode).toBe(201);

    const runRes = await app.inject({
      method: 'POST',
      url: `/v1/tasks/${taskKey}/runs`,
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({
        workflow: 'clarify',
        agent_profile: 'business-clarifier',
        workflow_config: { output_artifact: 'refined-spec.md' },
      }),
    });
    expect(runRes.statusCode).toBe(201);
    const run = JSON.parse(runRes.body);
    expect(run.agentProfileSnapshot.key).toBe('business-clarifier');
    expect(run.agentProfileSnapshot.capability).toBe('clarify');
    expect(run.agentProfileSnapshot.executorKey).toBe('polling-worker');
    expect(run.agentProfileSnapshot.executorConfig).toEqual({});

    const otherTaskRes = await app.inject({
      method: 'POST',
      url: '/v1/tasks',
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ board: 'test-board', title: 'Other project task' }),
    });
    const otherTaskKey: string = JSON.parse(otherTaskRes.body).key;
    const otherRunRes = await app.inject({
      method: 'POST',
      url: `/v1/tasks/${otherTaskKey}/runs`,
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ workflow: 'implement' }),
    });
    const otherRun = JSON.parse(otherRunRes.body);

    const pendingRes = await app.inject({
      method: 'GET',
      url: '/v1/runs?status=pending',
      headers: { authorization: `Bearer ${scoped.token}` },
    });
    expect(pendingRes.statusCode).toBe(200);
    const pendingRuns: Array<{ id: string }> = JSON.parse(pendingRes.body);
    expect(pendingRuns.some(candidate => candidate.id === run.id)).toBe(true);
    expect(pendingRuns.some(candidate => candidate.id === otherRun.id)).toBe(false);

    const forbiddenStartRes = await app.inject({
      method: 'POST',
      url: `/v1/runs/${otherRun.id}/start`,
      headers: { authorization: `Bearer ${scoped.token}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ worker: 'scoped-worker' }),
    });
    expect(forbiddenStartRes.statusCode).toBe(403);

    const startRes = await app.inject({
      method: 'POST',
      url: `/v1/runs/${run.id}/start`,
      headers: { authorization: `Bearer ${scoped.token}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ worker: 'scoped-worker' }),
    });
    expect(startRes.statusCode).toBe(200);

    const workItemRes = await app.inject({
      method: 'GET',
      url: `/v1/runs/${run.id}/work-item`,
      headers: { authorization: `Bearer ${scoped.token}` },
    });
    expect(workItemRes.statusCode).toBe(200);
    const workItem = JSON.parse(workItemRes.body);
    expect(workItem.task.key).toBe(taskKey);
    expect(workItem.workflowConfig).toEqual({ output_artifact: 'refined-spec.md' });
    expect(workItem.agentProfileSnapshot.key).toBe('business-clarifier');
    expect(workItem.agentProfileSnapshot.executorKey).toBe('polling-worker');
    expect(workItem.contextDocs.some((doc: { name: string }) => doc.name === 'existing-notes.md')).toBe(true);
    expect(workItem.comments.some((comment: { body: string }) => comment.body === 'Initial conversation')).toBe(true);
    expect(Array.isArray(workItem.previousRuns)).toBe(true);

    const finishRes = await app.inject({
      method: 'POST',
      url: `/v1/runs/${run.id}/finish`,
      headers: { authorization: `Bearer ${scoped.token}`, 'content-type': 'application/json' },
      payload: JSON.stringify({
        worker: 'scoped-worker',
        status: 'succeeded',
        artifacts: [{ name: 'refined-spec.md', content: '# Refined spec', mimeType: 'text/markdown' }],
        comments: [{ body: 'Clarification artifact attached.' }],
        output: { ok: true },
      }),
    });
    expect(finishRes.statusCode).toBe(200);
    expect(JSON.parse(finishRes.body).status).toBe('succeeded');

    const finalTaskRes = await app.inject({
      method: 'GET',
      url: `/v1/tasks/${taskKey}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const finalTask = JSON.parse(finalTaskRes.body);
    expect(finalTask.context.some((doc: { name: string; content: string }) =>
      doc.name === 'refined-spec.md' && doc.content === '# Refined spec'
    )).toBe(true);
    expect(finalTask.runs.find((candidate: { id: string }) => candidate.id === run.id).status).toBe('succeeded');

    const commentsRes = await app.inject({
      method: 'GET',
      url: `/v1/tasks/${taskKey}/comments`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const comments = JSON.parse(commentsRes.body);
    expect(comments.some((comment: { body: string }) => comment.body === 'Clarification artifact attached.')).toBe(true);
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
