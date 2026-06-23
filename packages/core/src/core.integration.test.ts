import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createPool, migrate, parseConfig,
  createTaskForProject, listProjectTasks, moveProjectTask, claimNextProjectTask,
  claimProjectTask, releaseProjectTask, completeProjectTask,
  addComment, listComments, listRuns, createRun,
  startRun, finishRun, getProjectTask, getTaskByExternal, attachContext, getContext,
  applyProjectConfig, getProjectWorkflow,
  createProject, createProjectIntegration, deleteProject, getProject, listProjectIntegrations,
  listEnabledProjectIntegrationsByProvider, listProjects, listProjectTemplates, updateProjectIntegration,
  getProjectIntegrationCredentials,
  createProjectWithIntegrations,
  createDesignDecision, getDesignDecision, listDesignDecisions, updateDesignDecision,
  ConflictError, NotFoundError, ValidationError } from './index.js';
import type pg from 'pg';

const DB_URL = process.env['DATABASE_URL'];
const taskRef = (task: { projectId: string; key: string }) => ({
  projectId: task.projectId,
  taskKey: task.key,
});

describe.skipIf(!DB_URL)('core integration tests', () => {
  let pool: pg.Pool;

  const WORKFLOW_YAML = `
name: test-project
initial_state: backlog
done_state: done

states:
  backlog:
    transitions: [in-progress, done]
  in-progress:
    on_enter:
      run_workflow: implement
      workflow_config:
        foo: bar
    transitions: [done, backlog]
  waiting:
    transitions: [in-progress, done]
  done: {}
`;

  beforeAll(async () => {
    process.env['AGENTBOARD_CREDENTIALS_KEY'] = '0123456789abcdef0123456789abcdef';
    pool = createPool(DB_URL);
    // Run migrations
    await migrate(DB_URL);
  });

  afterAll(async () => {
    await pool.end();
  });

  const TEST_SLUGS = [
    'test-project',
    'saas-project',
    'saas-apply-project',
    'provisioned-project',
    'scoped-keys-a',
    'scoped-keys-b',
    'delete-cascade-project',
  ];

  beforeEach(async () => {
    // Clean up test data before each test (tasks reference projects without cascade)
    const tasksOfProjects = `SELECT t.id FROM tasks t JOIN projects p ON p.id = t.project_id WHERE p.slug = ANY($1)`;
    await pool.query(`DELETE FROM runs WHERE task_id IN (${tasksOfProjects})`, [TEST_SLUGS]);
    await pool.query(`DELETE FROM comments WHERE task_id IN (${tasksOfProjects})`, [TEST_SLUGS]);
    await pool.query(`DELETE FROM context_docs WHERE task_id IN (${tasksOfProjects})`, [TEST_SLUGS]);
    await pool.query(`DELETE FROM events WHERE project_id IN (SELECT id FROM projects WHERE slug = ANY($1))`, [TEST_SLUGS]);
    await pool.query(`DELETE FROM tasks WHERE project_id IN (SELECT id FROM projects WHERE slug = ANY($1))`, [TEST_SLUGS]);
    await pool.query(`DELETE FROM projects WHERE slug = ANY($1)`, [TEST_SLUGS]);
    await createProject(pool, { name: 'test-project', config: parseConfig(WORKFLOW_YAML).config! });
  });

  // ---- project deletion cascade (migration 016) ----
  it('deleteProject cascades to tasks, runs and events', async () => {
    const project = await createProject(pool, {
      name: 'delete-cascade-project',
      config: parseConfig(WORKFLOW_YAML).config!,
    });
    const task = await createTaskForProject(pool, project.id, {
      title: 'doomed task',
      actor: 'tester',
    });
    const run = await createRun(pool, { projectId: project.id, taskKey: task.key, workflow: 'implement' });
    expect(run).not.toBeNull();

    const deleted = await deleteProject(pool, project.slug);
    expect(deleted).toBe(true);

    expect(await getProject(pool, project.id)).toBeNull();
    const tasksLeft = await pool.query('SELECT 1 FROM tasks WHERE project_id = $1', [project.id]);
    const runsLeft = await pool.query('SELECT 1 FROM runs WHERE id = $1', [run!.id]);
    const eventsLeft = await pool.query('SELECT 1 FROM events WHERE project_id = $1', [project.id]);
    expect(tasksLeft.rowCount).toBe(0);
    expect(runsLeft.rowCount).toBe(0);
    expect(eventsLeft.rowCount).toBe(0);

    expect(await deleteProject(pool, 'delete-cascade-project')).toBe(false);
  });

  // ---- migrate idempotency ----
  it('migrate is idempotent', async () => {
    const first = await migrate(DB_URL);
    // second call should apply nothing new
    const second = await migrate(DB_URL);
    expect(second).toHaveLength(0);
    // The first call may have returned [] if already applied in beforeAll
    // Either way, second is empty
  });

  it('lists built-in project templates', () => {
    const templates = listProjectTemplates();
    expect(templates.map(t => t.key)).toContain('software-team');
    expect(templates.find(t => t.key === 'software-team')!.defaultConfig.initialState).toBe('intake');
  });

  it('beforeEach provisions the internal project workflow', async () => {
    const projects = await listProjects(pool);
    const project = projects.find(p => p.slug === 'test-project');
    expect(project).toBeDefined();
    expect(project!.name).toBe('test-project');
    expect(project!.config.initialState).toBe('backlog');
  });

  it('creates a project from a built-in template and manages integrations', async () => {
    const project = await createProject(pool, {
      name: 'SaaS Project',
      templateKey: 'software-team',
    });

    expect(project.name).toBe('SaaS Project');
    expect(project.slug).toBe('saas-project');
    expect(project.slug).toBe('saas-project');
    expect(project.config.initialState).toBe('intake');
    expect(project.configYaml).toBe('');

    const jira = await createProjectIntegration(pool, project.id, {
      provider: 'jira',
      config: {
        projectKey: 'AB',
        statusMap: { Backlog: 'intake' },
      },
      credentials: {
        baseUrl: 'https://jira.example.test',
        email: 'agent@example.test',
        apiToken: 'jira-token',
        webhookSecret: 'jira-secret',
      },
    });
    expect(jira.provider).toBe('jira');
    expect(jira.credentialsRef).toBeNull();
    expect(jira.hasCredentials).toBe(true);
    expect(await getProjectIntegrationCredentials(pool, jira.id)).toEqual({
      baseUrl: 'https://jira.example.test',
      email: 'agent@example.test',
      apiToken: 'jira-token',
      webhookSecret: 'jira-secret',
    });

    const githubPrs = await createProjectIntegration(pool, project.slug, {
      provider: 'github_prs',
      name: 'github',
      config: {
        repository: 'acme/app',
        stateMap: { open: 'in-progress', merged: 'done' },
      },
    });
    expect(githubPrs.provider).toBe('github_prs');

    const enabledJira = await listEnabledProjectIntegrationsByProvider(pool, 'jira');
    const resolved = enabledJira.find(integration => integration.project.id === project.id);
    expect(resolved).toBeDefined();
    expect(resolved!.project.slug).toBe('saas-project');
    expect(resolved!.project.config.initialState).toBe('intake');
    expect(resolved!.config).toEqual({ projectKey: 'AB', statusMap: { Backlog: 'intake' } });

    const updated = await updateProjectIntegration(pool, project.id, jira.id, {
      enabled: false,
      config: { projectKey: 'AB', statusMap: { Done: 'done' } },
    });
    expect(updated.enabled).toBe(false);
    expect(updated.config).toEqual({ projectKey: 'AB', statusMap: { Done: 'done' } });

    const integrations = await listProjectIntegrations(pool, project.id);
    expect(integrations.map(i => i.provider).sort()).toEqual(['github_prs', 'jira']);
    expect(integrations.find(i => i.provider === 'jira')!.hasCredentials).toBe(true);

    const fetched = await getProject(pool, project.slug);
    expect(fetched!.id).toBe(project.id);
  });

  it('provisions a project and integrations in one application use case', async () => {
    const result = await createProjectWithIntegrations(pool, {
      name: 'Provisioned Project',
      templateKey: 'software-team',
      integrations: [
        {
          provider: 'jira',
          config: {
            projectKey: 'PV',
            statusMap: { Backlog: 'intake' },
          },
          credentials: {
            baseUrl: 'https://jira.example.test',
            email: 'agent@example.test',
            apiToken: 'jira-token',
          },
        },
        {
          provider: 'github_prs',
          name: 'github',
          config: {
            repository: 'acme/provisioned',
          },
        },
      ],
    });

    expect(result.project.slug).toBe('provisioned-project');
    expect(result.integrations.map(integration => integration.provider).sort()).toEqual(['github_prs', 'jira']);
    const jira = result.integrations.find(integration => integration.provider === 'jira')!;
    expect(jira.hasCredentials).toBe(true);
    expect(await getProjectIntegrationCredentials(pool, jira.id)).toMatchObject({
      baseUrl: 'https://jira.example.test',
      email: 'agent@example.test',
      apiToken: 'jira-token',
    });
  });

  it('supports project-first task APIs scoped by project', async () => {
    const projectA = await createProject(pool, {
      name: 'SaaS Project',
      templateKey: 'software-team',
    });
    const projectB = await createProject(pool, {
      name: 'SaaS Apply Project',
      templateKey: 'software-team',
    });

    const taskA = await createTaskForProject(pool, projectA.slug, {
      title: 'Project A task',
      actor: 'tester',
    });
    const taskB = await createTaskForProject(pool, projectB.id, {
      title: 'Project B task',
      actor: 'tester',
    });

    const projectATasks = await listProjectTasks(pool, projectA.id);
    expect(projectATasks.map(task => task.id)).toEqual([taskA.id]);
    expect(projectATasks.map(task => task.id)).not.toContain(taskB.id);

    const moved = await moveProjectTask(pool, projectA.id, taskA.key, 'clarify-business', 'tester');
    expect(moved.state).toBe('clarify-business');
    await expect(
      moveProjectTask(pool, projectB.id, 'missing-task-key', 'clarify-business', 'tester')
    ).rejects.toBeInstanceOf(NotFoundError);

    const claimed = await claimNextProjectTask(pool, projectB.slug, 'intake', 'worker-a');
    expect(claimed?.key).toBe(taskB.key);
    expect(claimed?.claimedBy).toBe('worker-a');
  });

  it('allocates duplicate project-local task keys and scopes operations by project', async () => {
    const projectA = await createProject(pool, {
      name: 'Scoped Keys A',
      config: parseConfig(WORKFLOW_YAML).config!,
    });
    const projectB = await createProject(pool, {
      name: 'Scoped Keys B',
      config: parseConfig(WORKFLOW_YAML).config!,
    });

    const taskA = await createTaskForProject(pool, projectA.id, {
      title: 'Project A duplicate key',
      state: 'backlog',
      actor: 'tester',
    });
    const taskB = await createTaskForProject(pool, projectB.id, {
      title: 'Project B duplicate key',
      state: 'backlog',
      actor: 'tester',
    });

    expect(taskA.key).toBe('1');
    expect(taskB.key).toBe('1');
    expect((await getProjectTask(pool, { projectId: projectA.id, taskKey: '1' }))?.id).toBe(taskA.id);
    expect((await getProjectTask(pool, { projectId: projectB.id, taskKey: '1' }))?.id).toBe(taskB.id);

    await addComment(pool, { projectId: projectA.id, taskKey: '1' }, {
      author: 'alice',
      body: 'A comment',
    });
    await addComment(pool, { projectId: projectB.id, taskKey: '1' }, {
      author: 'bob',
      body: 'B comment',
    });
    expect((await listComments(pool, { projectId: projectA.id, taskKey: '1' })).map(comment => comment.body))
      .toEqual(['A comment']);
    expect((await listComments(pool, { projectId: projectB.id, taskKey: '1' })).map(comment => comment.body))
      .toEqual(['B comment']);

    await attachContext(pool, { projectId: projectA.id, taskKey: '1' }, {
      name: 'notes.md',
      content: 'A notes',
      createdBy: 'alice',
    });
    await attachContext(pool, { projectId: projectB.id, taskKey: '1' }, {
      name: 'notes.md',
      content: 'B notes',
      createdBy: 'bob',
    });
    expect((await getContext(pool, { projectId: projectA.id, taskKey: '1' }))[0]!.content).toBe('A notes');
    expect((await getContext(pool, { projectId: projectB.id, taskKey: '1' }))[0]!.content).toBe('B notes');

    const runA = await createRun(pool, {
      projectId: projectA.id,
      taskKey: '1',
      workflow: 'implement',
    });
    const runB = await createRun(pool, {
      projectId: projectB.id,
      taskKey: '1',
      workflow: 'implement',
    });
    expect(runA).not.toBeNull();
    expect(runB).not.toBeNull();
    expect((await listRuns(pool, { projectId: projectA.id, taskKey: '1' })).map(run => run.id))
      .toEqual([runA!.id]);
    expect((await listRuns(pool, { projectId: projectB.id, taskKey: '1' })).map(run => run.id))
      .toEqual([runB!.id]);

    const claimedA = await claimProjectTask(pool, { projectId: projectA.id, taskKey: '1' }, 'worker-a');
    const claimedB = await claimProjectTask(pool, { projectId: projectB.id, taskKey: '1' }, 'worker-b');
    expect(claimedA.claimedBy).toBe('worker-a');
    expect(claimedB.claimedBy).toBe('worker-b');

    const releasedA = await releaseProjectTask(pool, { projectId: projectA.id, taskKey: '1' }, 'worker-a');
    expect(releasedA.claimedBy).toBeNull();

    const doneB = await completeProjectTask(pool, { projectId: projectB.id, taskKey: '1' }, 'worker-b');
    expect(doneB.state).toBe('done');
    expect((await getProjectTask(pool, { projectId: projectA.id, taskKey: '1' }))?.state).toBe('backlog');
  });

  it('allows the same provider external id in different projects', async () => {
    const projectA = await createProject(pool, {
      name: 'SaaS Project',
      templateKey: 'software-team',
    });
    const projectB = await createProject(pool, {
      name: 'SaaS Apply Project',
      templateKey: 'software-team',
    });

    const taskA = await createTaskForProject(pool, projectA.slug, {
      title: 'Project A external task',
      externalProvider: 'jira',
      externalId: 'SHARED-1',
      actor: 'tester',
    });
    const taskB = await createTaskForProject(pool, projectB.slug, {
      title: 'Project B external task',
      externalProvider: 'jira',
      externalId: 'SHARED-1',
      actor: 'tester',
    });

    expect(taskA.id).not.toBe(taskB.id);
    await expect(createTaskForProject(pool, projectA.slug, {
      title: 'Duplicate in project A',
      externalProvider: 'jira',
      externalId: 'SHARED-1',
      actor: 'tester',
    })).rejects.toMatchObject({ code: '23505' });

    expect((await getTaskByExternal(pool, 'jira', 'SHARED-1', { projectId: projectA.id }))?.id)
      .toBe(taskA.id);
    expect((await getTaskByExternal(pool, 'jira', 'SHARED-1', { projectId: projectB.id }))?.id)
      .toBe(taskB.id);
  });

  it('rejects an unknown project template', async () => {
    await expect(createProject(pool, {
      name: 'Bad Template',
      templateKey: 'does-not-exist',
    })).rejects.toBeInstanceOf(ValidationError);
  });

  it('creates, searches, and updates project design decisions', async () => {
    const project = await createProject(pool, {
      name: 'SaaS Project',
      templateKey: 'software-team',
    });

    const created = await createDesignDecision(pool, project.id, {
      key: 'adr-context-orchestrator',
      title: 'Use a server-side context orchestrator',
      status: 'accepted',
      decisionType: 'architecture',
      areaKeys: ['context', 'workers'],
      context: 'Workers need curated evidence without launching extra agents.',
      decision: 'The server gathers context programmatically for work-items.',
      consequences: 'Agents receive contextEvidence and avoid crawling sources.',
      constraints: 'No secrets in evidence.',
      sourceLinks: ['packages/core/src/application/contextOrchestrator.ts'],
      actor: 'tester',
    });

    expect(created.status).toBe('accepted');
    expect(created.areaKeys).toEqual(['context', 'workers']);
    expect(created.decidedAt).toBeInstanceOf(Date);

    const listed = await listDesignDecisions(pool, project.id, {
      area: 'context',
      status: 'accepted',
      query: 'curated evidence',
    });
    expect(listed.map(decision => decision.key)).toContain('adr-context-orchestrator');

    const updated = await updateDesignDecision(pool, project.id, 'adr-context-orchestrator', {
      status: 'superseded',
      supersedesKey: null,
      actor: 'tester',
    });
    expect(updated.status).toBe('superseded');

    const fetched = await getDesignDecision(pool, project.slug, 'adr-context-orchestrator');
    expect(fetched?.sourceLinks).toEqual(['packages/core/src/application/contextOrchestrator.ts']);
  });

  // ---- createTask fires trigger run exactly once on state with on_enter.run_workflow ----
  it('createTask into a state with on_enter fires trigger exactly once', async () => {
    const task = await createTaskForProject(pool, 'test-project', {
      title: 'Test task',
      state: 'in-progress', // has on_enter.run_workflow: implement
    });
    expect(task.state).toBe('in-progress');

    const runs = await listRuns(pool, taskRef(task));
    expect(runs).toHaveLength(1);
    expect(runs[0]!.workflow).toBe('implement');
    expect(runs[0]!.status).toBe('pending');
    expect(runs[0]!.dedupKey).toMatch(new RegExp(`^${task.id}:`));
  });

  it('createTask rejects an undeclared explicit state', async () => {
    await expect(createTaskForProject(pool, 'test-project', {
      title: 'Invalid state task',
      state: 'not-declared',
    })).rejects.toBeInstanceOf(ValidationError);
  });

  it('createTask with default initial state still works and fires initial-state trigger', async () => {
    await applyProjectConfig(pool, 'test-project', `
name: test-project
initial_state: in-progress
done_state: done

states:
  in-progress:
    on_enter:
      run_workflow: implement
    transitions: [done]
  done: {}
`);

    const task = await createTaskForProject(pool, 'test-project', {
      title: 'Default trigger task',
    });

    expect(task.state).toBe('in-progress');
    const runs = await listRuns(pool, taskRef(task));
    expect(runs).toHaveLength(1);
    expect(runs[0]!.workflow).toBe('implement');
  });

  // ---- moveProjectTask fires trigger run with different dedup key per state change ----
  it('moveProjectTask twice via two state changes produces distinct dedup keys', async () => {
    const task = await createTaskForProject(pool, 'test-project', { title: 'Move test', state: 'backlog' });
    // No trigger on backlog (no on_enter.run_workflow)
    const runsAfterCreate = await listRuns(pool, taskRef(task));
    expect(runsAfterCreate).toHaveLength(0);

    // Move to in-progress (has on_enter.run_workflow: implement)
    const moved1 = await moveProjectTask(pool, task.projectId, task.key, 'in-progress', 'tester');
    expect(moved1.state).toBe('in-progress');

    const runsAfterMove1 = await listRuns(pool, taskRef(task));
    expect(runsAfterMove1).toHaveLength(1);
    const dedupKey1 = runsAfterMove1[0]!.dedupKey!;

    // Move back to backlog, then in-progress again → new event id → new dedup key
    await moveProjectTask(pool, task.projectId, task.key, 'backlog', 'tester');
    await moveProjectTask(pool, task.projectId, task.key, 'in-progress', 'tester');

    const runsAfterMove2 = await listRuns(pool, taskRef(task));
    expect(runsAfterMove2).toHaveLength(2);
    const dedupKey2 = runsAfterMove2.find(r => r.dedupKey !== dedupKey1)!.dedupKey!;
    expect(dedupKey1).not.toBe(dedupKey2);
  });

  // ---- Replaying the SAME dedup key → null (no duplicate run) ----
  it('createRun with duplicate dedup key returns null', async () => {
    const task = await createTaskForProject(pool, 'test-project', { title: 'Dedup test', state: 'backlog' });
    const dedupKey = `${task.id}:event-123:implement`;

    const run1 = await createRun(pool, {
      projectId: task.projectId,
      taskKey: task.key,
      workflow: 'implement',
      dedupKey,
    });
    expect(run1).not.toBeNull();

    const run2 = await createRun(pool, {
      projectId: task.projectId,
      taskKey: task.key,
      workflow: 'implement',
      dedupKey, // same key
    });
    expect(run2).toBeNull();
  });

  // ---- onStateEntered trigger replays are deduped ----
  it('trigger policy dedup: moving to the same state via a replayed event fires run only once', async () => {
    // Simulate: create a run manually with the same dedup key that policy would use
    const task = await createTaskForProject(pool, 'test-project', { title: 'Policy dedup', state: 'backlog' });
    // Move to in-progress (fires trigger, creates run with dedupKey = task.id:event.id:implement)
    await moveProjectTask(pool, task.projectId, task.key, 'in-progress', 'tester');
    const runsBefore = await listRuns(pool, taskRef(task));
    expect(runsBefore).toHaveLength(1);
    const existingDedupKey = runsBefore[0]!.dedupKey!;

    // Attempt to manually create a run with the same dedup key → should return null
    const dupRun = await createRun(pool, {
      projectId: task.projectId,
      taskKey: task.key,
      workflow: 'implement',
      dedupKey: existingDedupKey,
    });
    expect(dupRun).toBeNull();

    // Only 1 run total
    const runsAfter = await listRuns(pool, taskRef(task));
    expect(runsAfter).toHaveLength(1);
  });

  // ---- claimNext concurrency: two parallel claims get different tasks ----
  it('claimNext concurrent: two workers get different tasks', async () => {
    // Create two tasks in backlog (no trigger)
    await createTaskForProject(pool, 'test-project', { title: 'Task A', state: 'backlog' });
    await createTaskForProject(pool, 'test-project', { title: 'Task B', state: 'backlog' });

    // Two concurrent claim attempts
    const [claimed1, claimed2] = await Promise.all([
      claimNextProjectTask(pool, 'test-project', 'backlog', 'worker-1', 3600),
      claimNextProjectTask(pool, 'test-project', 'backlog', 'worker-2', 3600),
    ]);

    expect(claimed1).not.toBeNull();
    expect(claimed2).not.toBeNull();
    // They should be different tasks
    expect(claimed1!.id).not.toBe(claimed2!.id);
    expect(claimed1!.claimedBy).toBe('worker-1');
    expect(claimed2!.claimedBy).toBe('worker-2');
  });

  // ---- claimNext returns null on empty queue ----
  it('claimNext returns null when queue is empty', async () => {
    const result = await claimNextProjectTask(pool, 'test-project', 'backlog', 'worker-1');
    expect(result).toBeNull();
  });

  // ---- Lease expiry reclaim ----
  it('expired lease allows reclaim by another worker', async () => {
    await createTaskForProject(pool, 'test-project', { title: 'Lease test', state: 'backlog' });

    // Claim with 1 second TTL
    const claimed = await claimNextProjectTask(pool, 'test-project', 'backlog', 'worker-1', 1);
    expect(claimed).not.toBeNull();

    // Manually expire the lease
    await pool.query(
      `UPDATE tasks SET lease_expires_at = now() - interval '1 second' WHERE id = $1`,
      [claimed!.id]
    );

    // Another worker can claim it
    const reclaimed = await claimNextProjectTask(pool, 'test-project', 'backlog', 'worker-2', 3600);
    expect(reclaimed).not.toBeNull();
    expect(reclaimed!.id).toBe(claimed!.id);
    expect(reclaimed!.claimedBy).toBe('worker-2');
  });

  // ---- waiting_on_human resume on comment ----
  it('adding a comment on a task with waiting_on_human run creates a new run', async () => {
    // Need a workflow with on_enter.run_workflow to have a run to put in waiting_on_human
    const task = await createTaskForProject(pool, 'test-project', { title: 'WOH task', state: 'backlog' });

    // Create a run manually and set it to waiting_on_human
    const run = await createRun(pool, {
      projectId: task.projectId,
      taskKey: task.key,
      workflow: 'implement',
    });
    expect(run).not.toBeNull();

    // Set run to waiting_on_human
    await pool.query(
      `UPDATE runs SET status = 'waiting_on_human' WHERE id = $1`,
      [run!.id]
    );

    // Add a comment → should resume (create new run)
    await addComment(pool, taskRef(task), {
      author: 'human-user',
      body: 'Here is my answer',
    });

    const runs = await listRuns(pool, taskRef(task));
    expect(runs).toHaveLength(2);
    const resumeRun = runs.find(r => r.id !== run!.id);
    expect(resumeRun).toBeDefined();
    expect(resumeRun!.workflow).toBe('implement');
    expect(resumeRun!.status).toBe('pending');
    // workflow_config should include resume_from
    expect((resumeRun!.workflowConfig as Record<string, unknown>)?.['resume_from']).toBe(run!.id);
  });

  // ---- releaseProjectTask ownership: non-owner cannot release another worker's lease ----
  it('releaseProjectTask throws ConflictError when caller does not own the lease', async () => {
    await createTaskForProject(pool, 'test-project', { title: 'Ownership test', state: 'backlog' });
    const claimed = await claimNextProjectTask(pool, 'test-project', 'backlog', 'worker-a', 3600);
    expect(claimed).not.toBeNull();

    await expect(releaseProjectTask(pool, taskRef(claimed!), 'worker-b')).rejects.toBeInstanceOf(ConflictError);

    // Original owner can still release
    await expect(releaseProjectTask(pool, taskRef(claimed!), 'worker-a')).resolves.toBeDefined();
  });

  // ---- claimProjectTask is atomic: concurrent claims by two workers -> only one succeeds ----
  it('claimProjectTask: concurrent claims - second caller gets ConflictError', async () => {
    const task = await createTaskForProject(pool, 'test-project', { title: 'Atomic claim', state: 'backlog' });

    const [r1, r2] = await Promise.allSettled([
      claimProjectTask(pool, taskRef(task), 'worker-x', 3600),
      claimProjectTask(pool, taskRef(task), 'worker-y', 3600),
    ]);

    const successes = [r1, r2].filter((r) => r.status === 'fulfilled');
    const failures = [r1, r2].filter((r) => r.status === 'rejected');
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);
    expect((failures[0] as PromiseRejectedResult).reason).toBeInstanceOf(ConflictError);
  });

  // ---- waiting_on_human dedup ----
  it('adding comment twice with the same external_id is deduped (null on second)', async () => {
    const task = await createTaskForProject(pool, 'test-project', { title: 'Dedup comment', state: 'backlog' });

    const c1 = await addComment(pool, taskRef(task), {
      author: 'user',
      body: 'First',
      externalId: 'jira-comment-1',
    });
    expect(c1).not.toBeNull();

    const c2 = await addComment(pool, taskRef(task), {
      author: 'user',
      body: 'First',
      externalId: 'jira-comment-1', // same external id
    });
    expect(c2).toBeNull();
  });

  it('applyProjectConfig with partial migrate map fails without moving tasks or config', async () => {
    const waiting = await createTaskForProject(pool, 'test-project', { title: 'Waiting orphan', state: 'waiting' });
    const progress = await createTaskForProject(pool, 'test-project', { title: 'Progress orphan', state: 'in-progress' });
    const beforeWorkflow = await getProjectWorkflow(pool, 'test-project');

    const newYaml = `
name: test-project
initial_state: backlog
done_state: done

states:
  backlog:
    transitions: [review, done]
  review:
    transitions: [done]
  done: {}
`;

    await expect(
      applyProjectConfig(pool, 'test-project', newYaml, { waiting: 'backlog' })
    ).rejects.toBeInstanceOf(ValidationError);

    const afterWorkflow = await getProjectWorkflow(pool, 'test-project');
    expect(afterWorkflow!.config.states).toHaveProperty('waiting');
    expect(afterWorkflow!.configYaml).toBe(beforeWorkflow!.configYaml);
    expect((await getProjectTask(pool, taskRef(waiting)))!.state).toBe('waiting');
    expect((await getProjectTask(pool, taskRef(progress)))!.state).toBe('in-progress');
  });

  it('applyProjectConfig rejects unknown migrate source states', async () => {
    const newYaml = `
name: test-project
initial_state: backlog
done_state: done

states:
  backlog:
    transitions: [done]
  done: {}
`;

    await expect(
      applyProjectConfig(pool, 'test-project', newYaml, { not_present: 'backlog' })
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('applyProjectConfig with full migrate map moves orphaned tasks without firing triggers', async () => {
    const waiting = await createTaskForProject(pool, 'test-project', { title: 'Waiting orphan', state: 'waiting' });
    const progress = await createTaskForProject(pool, 'test-project', { title: 'Progress orphan', state: 'in-progress' });
    const runsBefore = await listRuns(pool, taskRef(progress));

    const newYaml = `
name: test-project
initial_state: backlog
done_state: done

states:
  backlog:
    transitions: [review, done]
  review:
    on_enter:
      run_workflow: implement
    transitions: [done]
  done: {}
`;

    await applyProjectConfig(pool, 'test-project', newYaml, {
      waiting: 'backlog',
      'in-progress': 'review',
    });

    expect((await getProjectTask(pool, taskRef(waiting)))!.state).toBe('backlog');
    expect((await getProjectTask(pool, taskRef(progress)))!.state).toBe('review');
    expect(await listRuns(pool, taskRef(progress))).toHaveLength(runsBefore.length);
  });

  it('finishRun rejects pending, terminal, and wrong-worker finishes', async () => {
    const task = await createTaskForProject(pool, 'test-project', { title: 'Finish conflicts', state: 'backlog' });
    const pendingRun = await createRun(pool, {
      projectId: task.projectId,
      taskKey: task.key,
      workflow: 'implement',
    });
    expect(pendingRun).not.toBeNull();

    await expect(
      finishRun(pool, pendingRun!.id, { worker: 'worker-a', status: 'succeeded' })
    ).rejects.toBeInstanceOf(ConflictError);

    await startRun(pool, pendingRun!.id, 'worker-a');
    await expect(
      finishRun(pool, pendingRun!.id, { worker: 'worker-b', status: 'succeeded' })
    ).rejects.toBeInstanceOf(ConflictError);

    const finished = await finishRun(pool, pendingRun!.id, { worker: 'worker-a', status: 'succeeded' });
    expect(finished.status).toBe('succeeded');

    await expect(
      finishRun(pool, pendingRun!.id, { worker: 'worker-a', status: 'succeeded' })
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it('waiting_on_human releases the task lease only when the finishing worker still owns it', async () => {
    const sameOwnerTask = await createTaskForProject(pool, 'test-project', { title: 'WOH same owner', state: 'backlog' });
    await claimProjectTask(pool, taskRef(sameOwnerTask), 'worker-a', 3600);
    const sameOwnerRun = await createRun(pool, {
      projectId: sameOwnerTask.projectId,
      taskKey: sameOwnerTask.key,
      workflow: 'implement',
    });
    await startRun(pool, sameOwnerRun!.id, 'worker-a');
    await finishRun(pool, sameOwnerRun!.id, { worker: 'worker-a', status: 'waiting_on_human' });
    expect((await getProjectTask(pool, taskRef(sameOwnerTask)))!.claimedBy).toBeNull();

    const changedOwnerTask = await createTaskForProject(pool, 'test-project', { title: 'WOH changed owner', state: 'backlog' });
    await claimProjectTask(pool, taskRef(changedOwnerTask), 'worker-a', 3600);
    const changedOwnerRun = await createRun(pool, {
      projectId: changedOwnerTask.projectId,
      taskKey: changedOwnerTask.key,
      workflow: 'implement',
    });
    await startRun(pool, changedOwnerRun!.id, 'worker-a');
    await pool.query(
      `UPDATE tasks SET claimed_by = 'worker-b', lease_expires_at = now() + interval '1 hour' WHERE id = $1`,
      [changedOwnerTask.id]
    );

    await finishRun(pool, changedOwnerRun!.id, { worker: 'worker-a', status: 'waiting_on_human' });
    expect((await getProjectTask(pool, taskRef(changedOwnerTask)))!.claimedBy).toBe('worker-b');
  });

  it('concurrent same-name context attachments both succeed with sequential versions', async () => {
    const task = await createTaskForProject(pool, 'test-project', { title: 'Context race', state: 'backlog' });

    const docs = await Promise.all([
      attachContext(pool, taskRef(task), { name: 'notes.md', content: 'first', createdBy: 'agent-a' }),
      attachContext(pool, taskRef(task), { name: 'notes.md', content: 'second', createdBy: 'agent-b' }),
    ]);

    expect(docs.map((doc) => doc.version).sort((a, b) => a - b)).toEqual([1, 2]);
  });
});
