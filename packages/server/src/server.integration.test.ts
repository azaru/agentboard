import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { buildServer } from './app.js';
import {
  createPool,
  migrate,
  createApiKey,
} from '@agentboard/core';
import type { Pool } from 'pg';

const DB_URL = process.env['DATABASE_URL'];

describe.skipIf(!DB_URL)('server integration', () => {
  let pool: Pool;
  let adminToken: string;
  let workerToken: string;
  let adapterToken: string;
  let app: Awaited<ReturnType<typeof buildServer>>;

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
    const tasksOfProject = `SELECT t.id FROM tasks t JOIN projects p ON p.id = t.project_id WHERE p.slug = 'api-saas-project'`;
    await pool.query(`DELETE FROM runs WHERE task_id IN (${tasksOfProject})`);
    await pool.query(`DELETE FROM comments WHERE task_id IN (${tasksOfProject})`);
    await pool.query(`DELETE FROM context_docs WHERE task_id IN (${tasksOfProject})`);
    await pool.query(`DELETE FROM events WHERE project_id IN (SELECT id FROM projects WHERE slug = 'api-saas-project')`);
    await pool.query(`DELETE FROM tasks WHERE project_id IN (SELECT id FROM projects WHERE slug = 'api-saas-project')`);
    await pool.query(`DELETE FROM projects WHERE slug = 'api-saas-project'`);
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
    const res = await app.inject({ method: 'GET', url: '/v1/projects' });
    expect(res.statusCode).toBe(401);
    const body = JSON.parse(res.body);
    expect(body.error.code).toBe('unauthorized');
  });

  it('returns 401 for invalid token', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/projects',
      headers: { authorization: 'Bearer not-a-real-token' },
    });
    expect(res.statusCode).toBe(401);
    expect(JSON.parse(res.body).error.code).toBe('unauthorized');
  });

  it('does not mount board or generic task APIs', async () => {
    for (const request of [
      { method: 'GET', url: '/v1/boards' },
      { method: 'POST', url: '/v1/boards/apply' },
      { method: 'GET', url: '/v1/tasks?board=test-board' },
      { method: 'POST', url: '/v1/queues/todo/next' },
    ] as const) {
      const res = await app.inject({
        ...request,
        headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
        payload: request.method === 'POST' ? JSON.stringify({}) : undefined,
      });
      expect(res.statusCode).toBe(404);
    }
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
    expect(body.project.boardId).toBeUndefined();
    expect(body.project.boardName).toBeUndefined();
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
    expect(projects.every((project: { boardId?: string; boardName?: string }) =>
      project.boardId === undefined && project.boardName === undefined
    )).toBe(true);
  });

  it('project task routes create, list, move, and claim within a project', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectId}/tasks`,
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ title: 'Project API task', description: 'Created without board input' }),
    });
    expect(createRes.statusCode).toBe(201);
    const created = JSON.parse(createRes.body);
    expect(created.state).toBe('intake');
    expect(created.projectId).toBe(projectId);
    expect(created.boardId).toBeUndefined();

    const listRes = await app.inject({
      method: 'GET',
      url: `/v1/projects/${projectId}/tasks?state=intake`,
      headers: { authorization: `Bearer ${workerToken}` },
    });
    expect(listRes.statusCode).toBe(200);
    const listed = JSON.parse(listRes.body).find((task: { key: string }) => task.key === created.key);
    expect(listed.projectId).toBe(projectId);
    expect(listed.boardId).toBeUndefined();

    const moveRes = await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectId}/tasks/${created.key}/move`,
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ to: 'clarify-business' }),
    });
    expect(moveRes.statusCode).toBe(200);
    expect(JSON.parse(moveRes.body).state).toBe('clarify-business');

    const claimRes = await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectId}/tasks/claim-next`,
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ state: 'clarify-business', worker: 'project-worker' }),
    });
    expect(claimRes.statusCode).toBe(200);
    const claimed = JSON.parse(claimRes.body);
    expect(claimed.key).toBe(created.key);
    expect(claimed.claimedBy).toBe('project-worker');
    expect(claimed.projectId).toBe(projectId);
    expect(claimed.boardId).toBeUndefined();
  });

  it('project task routes support task detail, comments, context, runs, leases, and done', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectId}/tasks`,
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({
        title: 'Project concrete task',
        description: 'Task-scoped project routes',
        state: 'review',
      }),
    });
    expect(createRes.statusCode).toBe(201);
    const created = JSON.parse(createRes.body);

    const detailRes = await app.inject({
      method: 'GET',
      url: `/v1/projects/${projectId}/tasks/${created.key}`,
      headers: { authorization: `Bearer ${workerToken}` },
    });
    expect(detailRes.statusCode).toBe(200);
    const detail = JSON.parse(detailRes.body);
    expect(detail.key).toBe(created.key);
    expect(detail.projectId).toBe(projectId);
    expect(detail.boardId).toBeUndefined();

    const commentRes = await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectId}/tasks/${created.key}/comments`,
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ author: 'alice', body: 'project comment' }),
    });
    expect(commentRes.statusCode).toBe(201);

    const commentsRes = await app.inject({
      method: 'GET',
      url: `/v1/projects/${projectId}/tasks/${created.key}/comments`,
      headers: { authorization: `Bearer ${workerToken}` },
    });
    expect(commentsRes.statusCode).toBe(200);
    expect(JSON.parse(commentsRes.body)).toHaveLength(1);

    const contextPostRes = await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectId}/tasks/${created.key}/context`,
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ name: 'spec', content: '# Project Spec', created_by: 'agent' }),
    });
    expect(contextPostRes.statusCode).toBe(201);

    const contextGetRes = await app.inject({
      method: 'GET',
      url: `/v1/projects/${projectId}/tasks/${created.key}/context`,
      headers: { authorization: `Bearer ${workerToken}` },
    });
    expect(contextGetRes.statusCode).toBe(200);
    expect(JSON.parse(contextGetRes.body).docs[0].name).toBe('spec');

    const runRes = await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectId}/tasks/${created.key}/runs`,
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ workflow: 'implement' }),
    });
    expect(runRes.statusCode).toBe(201);
    expect(JSON.parse(runRes.body).workflow).toBe('implement');

    const claimRes = await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectId}/tasks/${created.key}/claim`,
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ worker: 'project-worker' }),
    });
    expect(claimRes.statusCode).toBe(200);
    expect(JSON.parse(claimRes.body).claimedBy).toBe('project-worker');

    const releaseRes = await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectId}/tasks/${created.key}/release`,
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ worker: 'project-worker' }),
    });
    expect(releaseRes.statusCode).toBe(200);
    expect(JSON.parse(releaseRes.body).claimedBy).toBeNull();

    const doneRes = await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectId}/tasks/${created.key}/done`,
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ worker: 'project-worker', output: { ok: true } }),
    });
    expect(doneRes.statusCode).toBe(200);
    const doneTask = JSON.parse(doneRes.body);
    expect(doneTask.state).toBe('done');
    expect(doneTask.projectId).toBe(projectId);
    expect(doneTask.boardId).toBeUndefined();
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
    let createdPageSeq = 0;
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
        createdPageSeq++;
        return new Response(JSON.stringify({
          id: `published-${createdPageSeq}`,
          title: 'APIS refined spec',
          spaceId: 'space-1',
          version: { number: 1, createdAt: '2026-06-01T00:00:00.000Z' },
          _links: { webui: `/wiki/spaces/ENG/pages/published-${createdPageSeq}` },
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
      url: `/v1/projects/${projectId}/tasks`,
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({
        title: 'API docs task',
        description: 'Workers need work-item documentation.',
      }),
    });
    const taskKey: string = JSON.parse(taskRes.body).key;

    const runRes = await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectId}/tasks/${taskKey}/runs`,
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({
        workflow: 'clarify',
        workflow_config: { context_sources: ['project.docs'], output_artifact: 'refined-spec.md' },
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
    expect(workItem.task.projectId).toBe(projectId);
    expect(workItem.task.boardId).toBeUndefined();
    expect(workItem.documentation.some((doc: { title: string }) => doc.title === 'Remote worker docs')).toBe(true);
    expect(workItem.contextEvidence.some((item: {
      sourceKey: string;
      provider: string;
      kind: string;
      title: string;
    }) =>
      item.sourceKey === 'project.docs' &&
      item.provider === 'agentboard-context' &&
      item.kind === 'documentation' &&
      item.title === 'Remote worker docs'
    )).toBe(true);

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

    const decisionRes = await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectId}/design-decisions`,
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({
        key: 'adr-context-orchestrator',
        title: 'Use server-side context orchestration',
        status: 'accepted',
        decision_type: 'architecture',
        area_keys: ['context', 'workers'],
        context: 'Workers need curated evidence without launching extra agents.',
        decision: 'The server prepares contextEvidence before workers run.',
        consequences: 'Workers consume evidence instead of crawling sources.',
        constraints: 'No secrets in contextEvidence.',
        source_links: ['packages/core/src/application/contextOrchestrator.ts'],
      }),
    });
    expect(decisionRes.statusCode).toBe(201);

    const publishDecisionRes = await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectId}/design-decisions/adr-context-orchestrator/publish`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(publishDecisionRes.statusCode).toBe(200);
    expect(JSON.parse(publishDecisionRes.body).confluencePublishKey)
      .toBe('docs:agentboard:adr:adr-context-orchestrator');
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

  it('POST /v1/runs/:id/finish requires and validates worker ownership', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectId}/tasks`,
      headers: { authorization: `Bearer ${adapterToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ title: 'Run ownership task' }),
    });
    const rKey: string = JSON.parse(createRes.body).key;

    const runRes = await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectId}/tasks/${rKey}/runs`,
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

  it('returns camelCase task, run, and event response fields', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectId}/tasks`,
      headers: { authorization: `Bearer ${adapterToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ title: 'Camel case task' }),
    });
    const key: string = JSON.parse(createRes.body).key;

    await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectId}/tasks/${key}/claim`,
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ worker: 'camel-worker' }),
    });

    const tasksRes = await app.inject({
      method: 'GET',
      url: `/v1/projects/${projectId}/tasks`,
      headers: { authorization: `Bearer ${workerToken}` },
    });
    const task = JSON.parse(tasksRes.body).find((t: { key: string }) => t.key === key);
    expect(task.claimedBy).toBe('camel-worker');
    expect(task.leaseExpiresAt).toBeTruthy();
    expect(task.claimed_by).toBeUndefined();

    const runRes = await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectId}/tasks/${key}/runs`,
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
    expect(providers.find(provider => provider.provider === 'agentboard-context')?.capabilities)
      .toContain('contextSources');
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
      url: `/v1/projects/${projectId}/tasks`,
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({
        title: 'Clarify remote worker contract',
        description: 'Need a remote worker API contract.',
      }),
    });
    expect(taskRes.statusCode).toBe(201);
    const taskKey: string = JSON.parse(taskRes.body).key;

    const contextRes = await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectId}/tasks/${taskKey}/context`,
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
      url: `/v1/projects/${projectId}/tasks/${taskKey}/comments`,
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ author: 'tester', body: 'Initial conversation' }),
    });
    expect(commentRes.statusCode).toBe(201);

    const runRes = await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectId}/tasks/${taskKey}/runs`,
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
      url: `/v1/projects/${projectId}/tasks`,
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ title: 'Other project task' }),
    });
    const otherTaskKey: string = JSON.parse(otherTaskRes.body).key;
    const otherRunRes = await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectId}/tasks/${otherTaskKey}/runs`,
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
    expect(workItem.task.projectId).toBe(projectId);
    expect(workItem.task.boardId).toBeUndefined();
    expect(workItem.workflowConfig).toEqual({ output_artifact: 'refined-spec.md' });
    expect(workItem.agentProfileSnapshot.key).toBe('business-clarifier');
    expect(workItem.agentProfileSnapshot.executorKey).toBe('polling-worker');
    expect(workItem.contextDocs.some((doc: { name: string }) => doc.name === 'existing-notes.md')).toBe(true);
    expect(workItem.comments.some((comment: { body: string }) => comment.body === 'Initial conversation')).toBe(true);
    expect(Array.isArray(workItem.previousRuns)).toBe(true);
    expect(workItem.contextEvidence).toEqual([]);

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
      url: `/v1/projects/${projectId}/tasks/${taskKey}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const finalTask = JSON.parse(finalTaskRes.body);
    expect(finalTask.context.some((doc: { name: string; content: string }) =>
      doc.name === 'refined-spec.md' && doc.content === '# Refined spec'
    )).toBe(true);
    expect(finalTask.runs.find((candidate: { id: string }) => candidate.id === run.id).status).toBe('succeeded');

    const commentsRes = await app.inject({
      method: 'GET',
      url: `/v1/projects/${projectId}/tasks/${taskKey}/comments`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const comments = JSON.parse(commentsRes.body);
    expect(comments.some((comment: { body: string }) => comment.body === 'Clarification artifact attached.')).toBe(true);
  });

  it('adds accepted design decisions to work-item evidence and warns for uncovered areas', async () => {
    const decisionRes = await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectId}/design-decisions`,
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({
        key: 'adr-worker-context',
        title: 'Workers consume prepared context',
        status: 'accepted',
        decision_type: 'architecture',
        area_keys: ['context'],
        context: 'Workers should not launch other workers for context collection.',
        decision: 'Server-side contextEvidence is prepared before execution.',
        consequences: 'Workers read project decisions from work-item evidence.',
      }),
    });
    expect(decisionRes.statusCode).toBe(201);

    const taskRes = await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectId}/tasks`,
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({
        title: 'Clarify context strategy',
        description: 'Need the worker context decision.',
      }),
    });
    const taskKey: string = JSON.parse(taskRes.body).key;

    const runRes = await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectId}/tasks/${taskKey}/runs`,
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({
        workflow: 'clarify',
        workflow_config: {
          context_sources: ['project.decisions'],
          decision_areas: ['context', 'missing-area'],
          decision_limit: 5,
        },
      }),
    });
    expect(runRes.statusCode).toBe(201);
    const run = JSON.parse(runRes.body);

    const workItemRes = await app.inject({
      method: 'GET',
      url: `/v1/runs/${run.id}/work-item`,
      headers: { authorization: `Bearer ${workerToken}` },
    });
    expect(workItemRes.statusCode).toBe(200);
    const workItem = JSON.parse(workItemRes.body);
    const decision = workItem.contextEvidence.find((item: {
      kind: string;
      sourceKey: string;
      metadata?: { key?: string };
      content: string;
    }) => item.kind === 'decision' && item.sourceKey === 'project.decisions');
    expect(decision?.metadata?.key).toBe('adr-worker-context');
    expect(decision?.content).toContain('Server-side contextEvidence');

    const eventsRes = await app.inject({
      method: 'GET',
      url: '/v1/events',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const events = JSON.parse(eventsRes.body);
    expect(events.some((event: { type: string; runId?: string }) =>
      event.type === 'decision.evidence_attached' && event.runId === run.id
    )).toBe(true);
    expect(events.some((event: { type: string; runId?: string; payload?: { area?: string } }) =>
      event.type === 'decision.check_warning' &&
      event.runId === run.id &&
      event.payload?.area === 'missing-area'
    )).toBe(true);
  });

  it('fails run finish when workflow artifact validation is not satisfied', async () => {
    const taskRes = await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectId}/tasks`,
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({
        title: 'Business clarify must produce refined spec',
        state: 'clarify-business',
      }),
    });
    expect(taskRes.statusCode).toBe(201);
    const taskKey: string = JSON.parse(taskRes.body).key;

    const runsRes = await app.inject({
      method: 'GET',
      url: `/v1/runs?task=${taskKey}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const run = JSON.parse(runsRes.body).find((candidate: { workflow: string }) =>
      candidate.workflow === 'clarify'
    );
    expect(run).toBeDefined();

    const startRes = await app.inject({
      method: 'POST',
      url: `/v1/runs/${run.id}/start`,
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ worker: 'validator-worker' }),
    });
    expect(startRes.statusCode).toBe(200);

    const finishRes = await app.inject({
      method: 'POST',
      url: `/v1/runs/${run.id}/finish`,
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({
        worker: 'validator-worker',
        status: 'succeeded',
        artifacts: [],
      }),
    });
    expect(finishRes.statusCode).toBe(422);
    expect(JSON.parse(finishRes.body).error.message).toContain('refined-spec.md');
  });

  it('adds similar completed tasks to work-item context evidence', async () => {
    const priorTaskRes = await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectId}/tasks`,
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({
        title: 'OAuth billing integration',
        description: 'Completed work for OAuth billing callbacks and retry rules.',
        state: 'done',
      }),
    });
    expect(priorTaskRes.statusCode).toBe(201);
    const priorTask = JSON.parse(priorTaskRes.body);

    const priorContextRes = await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectId}/tasks/${priorTask.key}/context`,
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({
        name: 'refined-spec.md',
        content: 'Use idempotent callback processing for OAuth billing retries.',
        created_by: 'tester',
      }),
    });
    expect(priorContextRes.statusCode).toBe(201);

    const currentTaskRes = await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectId}/tasks`,
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({
        title: 'OAuth billing retry clarification',
        description: 'Clarify retry behavior for OAuth billing callbacks.',
      }),
    });
    expect(currentTaskRes.statusCode).toBe(201);
    const currentTask = JSON.parse(currentTaskRes.body);

    const runRes = await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectId}/tasks/${currentTask.key}/runs`,
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({
        workflow: 'clarify',
        workflow_config: {
          context_sources: ['task.description', 'context.refined-spec', 'similar_tasks'],
          context_limit: 3,
        },
      }),
    });
    expect(runRes.statusCode).toBe(201);
    const run = JSON.parse(runRes.body);

    const workItemRes = await app.inject({
      method: 'GET',
      url: `/v1/runs/${run.id}/work-item`,
      headers: { authorization: `Bearer ${workerToken}` },
    });
    expect(workItemRes.statusCode).toBe(200);
    const workItem = JSON.parse(workItemRes.body);
    const similar = workItem.contextEvidence.find((item: {
      sourceKey: string;
      kind: string;
      title: string;
      content: string;
      metadata?: { taskKey?: string; contextDocNames?: string[] };
    }) => item.sourceKey === 'similar_tasks' && item.kind === 'task');
    expect(similar?.metadata?.taskKey).toBe(priorTask.key);
    expect(similar?.title).toContain('OAuth billing integration');
    expect(similar?.content).toContain('idempotent callback processing');
    expect(similar?.metadata?.contextDocNames).toContain('refined-spec.md');
    expect(workItem.contextEvidence.some((item: { metadata?: { taskKey?: string } }) =>
      item.metadata?.taskKey === currentTask.key
    )).toBe(false);

    const eventsRes = await app.inject({
      method: 'GET',
      url: '/v1/events',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const events = JSON.parse(eventsRes.body);
    expect(events.some((event: { type: string; runId?: string; payload?: { source?: string } }) =>
      event.type === 'context.gathered' &&
      event.runId === run.id &&
      event.payload?.source === 'similar_tasks'
    )).toBe(true);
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

  // ---- Project task move fires a run (trigger policy) ----
  it('moving a task with on_enter.run_workflow creates a pending run', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectId}/tasks`,
      headers: { authorization: `Bearer ${adapterToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ title: 'Trigger test' }),
    });
    const tKey: string = JSON.parse(createRes.body).key;

    await app.inject({
      method: 'POST',
      url: `/v1/projects/${projectId}/tasks/${tKey}/move`,
      headers: { authorization: `Bearer ${workerToken}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ to: 'clarify-business' }),
    });

    const runsRes = await app.inject({
      method: 'GET',
      url: `/v1/runs?task=${tKey}`,
      headers: { authorization: `Bearer ${workerToken}` },
    });
    expect(runsRes.statusCode).toBe(200);
    const runs: Array<{ workflow: string; status: string }> = JSON.parse(runsRes.body);
    const autoRun = runs.find((r) => r.workflow === 'clarify');
    expect(autoRun).toBeDefined();
    expect(autoRun?.status).toBe('pending');
  });
});
