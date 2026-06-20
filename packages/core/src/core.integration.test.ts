import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createPool, migrate, applyBoardConfig, createTask, moveTask,
  claimNext, claimTask, releaseTask, addComment, listRuns, createRun,
  startRun, finishRun, getTask, getBoard, attachContext,
  createProject, createProjectIntegration, getProject, listProjectIntegrations,
  listEnabledProjectIntegrationsByProvider, listProjects, listProjectTemplates, updateProjectIntegration,
  getProjectIntegrationCredentials,
  ConflictError, ValidationError } from './index.js';
import type pg from 'pg';

const DB_URL = process.env['DATABASE_URL'];

describe.skipIf(!DB_URL)('core integration tests', () => {
  let pool: pg.Pool;

  const BOARD_YAML = `
name: test-board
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

  beforeEach(async () => {
    // Clean up test data before each test
    await pool.query(`DELETE FROM runs WHERE task_id IN (SELECT id FROM tasks WHERE board_id IN (SELECT id FROM boards WHERE name = 'test-board'))`);
    await pool.query(`DELETE FROM comments WHERE task_id IN (SELECT id FROM tasks WHERE board_id IN (SELECT id FROM boards WHERE name = 'test-board'))`);
    await pool.query(`DELETE FROM context_docs WHERE task_id IN (SELECT id FROM tasks WHERE board_id IN (SELECT id FROM boards WHERE name = 'test-board'))`);
    await pool.query(`DELETE FROM events WHERE board_id IN (SELECT id FROM boards WHERE name = 'test-board')`);
    await pool.query(`DELETE FROM tasks WHERE board_id IN (SELECT id FROM boards WHERE name = 'test-board')`);
    await pool.query(`DELETE FROM boards WHERE name = 'test-board'`);
    await pool.query(`DELETE FROM boards WHERE name IN ('saas-project', 'saas-apply-project')`);
    await applyBoardConfig(pool, BOARD_YAML);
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

  it('applyBoardConfig ensures a compatibility project exists', async () => {
    const projects = await listProjects(pool);
    const project = projects.find(p => p.boardName === 'test-board');
    expect(project).toBeDefined();
    expect(project!.name).toBe('test-board');
    expect(project!.config.initialState).toBe('backlog');
  });

  it('creates a project from a built-in template and manages integrations', async () => {
    const project = await createProject(pool, {
      name: 'SaaS Project',
      templateKey: 'software-team',
    });

    expect(project.name).toBe('SaaS Project');
    expect(project.slug).toBe('saas-project');
    expect(project.boardName).toBe('saas-project');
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
    expect(resolved!.board.name).toBe('saas-project');
    expect(resolved!.board.config.initialState).toBe('intake');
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

  it('rejects an unknown project template', async () => {
    await expect(createProject(pool, {
      name: 'Bad Template',
      templateKey: 'does-not-exist',
    })).rejects.toBeInstanceOf(ValidationError);
  });

  // ---- createTask fires trigger run exactly once on state with on_enter.run_workflow ----
  it('createTask into a state with on_enter fires trigger exactly once', async () => {
    const task = await createTask(pool, {
      board: 'test-board',
      title: 'Test task',
      state: 'in-progress', // has on_enter.run_workflow: implement
    });
    expect(task.state).toBe('in-progress');

    const runs = await listRuns(pool, { taskKey: task.key });
    expect(runs).toHaveLength(1);
    expect(runs[0]!.workflow).toBe('implement');
    expect(runs[0]!.status).toBe('pending');
    expect(runs[0]!.dedupKey).toMatch(new RegExp(`^${task.id}:`));
  });

  it('createTask rejects an undeclared explicit state', async () => {
    await expect(createTask(pool, {
      board: 'test-board',
      title: 'Invalid state task',
      state: 'not-declared',
    })).rejects.toBeInstanceOf(ValidationError);
  });

  it('createTask with default initial state still works and fires initial-state trigger', async () => {
    await applyBoardConfig(pool, `
name: test-board
initial_state: in-progress
done_state: done

states:
  in-progress:
    on_enter:
      run_workflow: implement
    transitions: [done]
  done: {}
`);

    const task = await createTask(pool, {
      board: 'test-board',
      title: 'Default trigger task',
    });

    expect(task.state).toBe('in-progress');
    const runs = await listRuns(pool, { taskKey: task.key });
    expect(runs).toHaveLength(1);
    expect(runs[0]!.workflow).toBe('implement');
  });

  // ---- moveTask fires trigger run with different dedup key per state change ----
  it('moveTask twice via two state changes produces distinct dedup keys', async () => {
    const task = await createTask(pool, { board: 'test-board', title: 'Move test', state: 'backlog' });
    // No trigger on backlog (no on_enter.run_workflow)
    const runsAfterCreate = await listRuns(pool, { taskKey: task.key });
    expect(runsAfterCreate).toHaveLength(0);

    // Move to in-progress (has on_enter.run_workflow: implement)
    const moved1 = await moveTask(pool, task.key, 'in-progress', 'tester');
    expect(moved1.state).toBe('in-progress');

    const runsAfterMove1 = await listRuns(pool, { taskKey: task.key });
    expect(runsAfterMove1).toHaveLength(1);
    const dedupKey1 = runsAfterMove1[0]!.dedupKey!;

    // Move back to backlog, then in-progress again → new event id → new dedup key
    await moveTask(pool, task.key, 'backlog', 'tester');
    await moveTask(pool, task.key, 'in-progress', 'tester');

    const runsAfterMove2 = await listRuns(pool, { taskKey: task.key });
    expect(runsAfterMove2).toHaveLength(2);
    const dedupKey2 = runsAfterMove2.find(r => r.dedupKey !== dedupKey1)!.dedupKey!;
    expect(dedupKey1).not.toBe(dedupKey2);
  });

  // ---- Replaying the SAME dedup key → null (no duplicate run) ----
  it('createRun with duplicate dedup key returns null', async () => {
    const task = await createTask(pool, { board: 'test-board', title: 'Dedup test', state: 'backlog' });
    const dedupKey = `${task.id}:event-123:implement`;

    const run1 = await createRun(pool, {
      taskKey: task.key,
      workflow: 'implement',
      dedupKey,
    });
    expect(run1).not.toBeNull();

    const run2 = await createRun(pool, {
      taskKey: task.key,
      workflow: 'implement',
      dedupKey, // same key
    });
    expect(run2).toBeNull();
  });

  // ---- onStateEntered trigger replays are deduped ----
  it('trigger policy dedup: moving to the same state via a replayed event fires run only once', async () => {
    // Simulate: create a run manually with the same dedup key that policy would use
    const task = await createTask(pool, { board: 'test-board', title: 'Policy dedup', state: 'backlog' });
    // Move to in-progress (fires trigger, creates run with dedupKey = task.id:event.id:implement)
    await moveTask(pool, task.key, 'in-progress', 'tester');
    const runsBefore = await listRuns(pool, { taskKey: task.key });
    expect(runsBefore).toHaveLength(1);
    const existingDedupKey = runsBefore[0]!.dedupKey!;

    // Attempt to manually create a run with the same dedup key → should return null
    const dupRun = await createRun(pool, {
      taskKey: task.key,
      workflow: 'implement',
      dedupKey: existingDedupKey,
    });
    expect(dupRun).toBeNull();

    // Only 1 run total
    const runsAfter = await listRuns(pool, { taskKey: task.key });
    expect(runsAfter).toHaveLength(1);
  });

  // ---- claimNext concurrency: two parallel claims get different tasks ----
  it('claimNext concurrent: two workers get different tasks', async () => {
    // Create two tasks in backlog (no trigger)
    await createTask(pool, { board: 'test-board', title: 'Task A', state: 'backlog' });
    await createTask(pool, { board: 'test-board', title: 'Task B', state: 'backlog' });

    // Two concurrent claim attempts
    const [claimed1, claimed2] = await Promise.all([
      claimNext(pool, 'test-board', 'backlog', 'worker-1', 3600),
      claimNext(pool, 'test-board', 'backlog', 'worker-2', 3600),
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
    const result = await claimNext(pool, 'test-board', 'backlog', 'worker-1');
    expect(result).toBeNull();
  });

  // ---- Lease expiry reclaim ----
  it('expired lease allows reclaim by another worker', async () => {
    await createTask(pool, { board: 'test-board', title: 'Lease test', state: 'backlog' });

    // Claim with 1 second TTL
    const claimed = await claimNext(pool, 'test-board', 'backlog', 'worker-1', 1);
    expect(claimed).not.toBeNull();

    // Manually expire the lease
    await pool.query(
      `UPDATE tasks SET lease_expires_at = now() - interval '1 second' WHERE id = $1`,
      [claimed!.id]
    );

    // Another worker can claim it
    const reclaimed = await claimNext(pool, 'test-board', 'backlog', 'worker-2', 3600);
    expect(reclaimed).not.toBeNull();
    expect(reclaimed!.id).toBe(claimed!.id);
    expect(reclaimed!.claimedBy).toBe('worker-2');
  });

  // ---- waiting_on_human resume on comment ----
  it('adding a comment on a task with waiting_on_human run creates a new run', async () => {
    // Need a board with on_enter.run_workflow to have a run to put in waiting_on_human
    const task = await createTask(pool, { board: 'test-board', title: 'WOH task', state: 'backlog' });

    // Create a run manually and set it to waiting_on_human
    const run = await createRun(pool, {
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
    await addComment(pool, task.key, {
      author: 'human-user',
      body: 'Here is my answer',
    });

    const runs = await listRuns(pool, { taskKey: task.key });
    expect(runs).toHaveLength(2);
    const resumeRun = runs.find(r => r.id !== run!.id);
    expect(resumeRun).toBeDefined();
    expect(resumeRun!.workflow).toBe('implement');
    expect(resumeRun!.status).toBe('pending');
    // workflow_config should include resume_from
    expect((resumeRun!.workflowConfig as Record<string, unknown>)?.['resume_from']).toBe(run!.id);
  });

  // ---- releaseTask ownership: non-owner cannot release another worker's lease ----
  it('releaseTask throws ConflictError when caller does not own the lease', async () => {
    await createTask(pool, { board: 'test-board', title: 'Ownership test', state: 'backlog' });
    const claimed = await claimNext(pool, 'test-board', 'backlog', 'worker-a', 3600);
    expect(claimed).not.toBeNull();

    await expect(releaseTask(pool, claimed!.key, 'worker-b')).rejects.toBeInstanceOf(ConflictError);

    // Original owner can still release
    await expect(releaseTask(pool, claimed!.key, 'worker-a')).resolves.toBeDefined();
  });

  // ---- claimTask is atomic: concurrent claims by two workers → only one succeeds ----
  it('claimTask: concurrent claims — second caller gets ConflictError', async () => {
    const task = await createTask(pool, { board: 'test-board', title: 'Atomic claim', state: 'backlog' });

    const [r1, r2] = await Promise.allSettled([
      claimTask(pool, task.key, 'worker-x', 3600),
      claimTask(pool, task.key, 'worker-y', 3600),
    ]);

    const successes = [r1, r2].filter((r) => r.status === 'fulfilled');
    const failures = [r1, r2].filter((r) => r.status === 'rejected');
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);
    expect((failures[0] as PromiseRejectedResult).reason).toBeInstanceOf(ConflictError);
  });

  // ---- waiting_on_human dedup ----
  it('adding comment twice with the same external_id is deduped (null on second)', async () => {
    const task = await createTask(pool, { board: 'test-board', title: 'Dedup comment', state: 'backlog' });

    const c1 = await addComment(pool, task.key, {
      author: 'user',
      body: 'First',
      externalId: 'jira-comment-1',
    });
    expect(c1).not.toBeNull();

    const c2 = await addComment(pool, task.key, {
      author: 'user',
      body: 'First',
      externalId: 'jira-comment-1', // same external id
    });
    expect(c2).toBeNull();
  });

  it('applyBoardConfig with partial migrate map fails without moving tasks or config', async () => {
    const waiting = await createTask(pool, { board: 'test-board', title: 'Waiting orphan', state: 'waiting' });
    const progress = await createTask(pool, { board: 'test-board', title: 'Progress orphan', state: 'in-progress' });
    const beforeBoard = await getBoard(pool, 'test-board');

    const newYaml = `
name: test-board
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
      applyBoardConfig(pool, newYaml, { waiting: 'backlog' })
    ).rejects.toBeInstanceOf(ValidationError);

    const afterBoard = await getBoard(pool, 'test-board');
    expect(afterBoard!.config.states).toHaveProperty('waiting');
    expect(afterBoard!.configYaml).toBe(beforeBoard!.configYaml);
    expect((await getTask(pool, waiting.key))!.state).toBe('waiting');
    expect((await getTask(pool, progress.key))!.state).toBe('in-progress');
  });

  it('applyBoardConfig rejects unknown migrate source states', async () => {
    const newYaml = `
name: test-board
initial_state: backlog
done_state: done

states:
  backlog:
    transitions: [done]
  done: {}
`;

    await expect(
      applyBoardConfig(pool, newYaml, { not_present: 'backlog' })
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('applyBoardConfig with full migrate map moves orphaned tasks without firing triggers', async () => {
    const waiting = await createTask(pool, { board: 'test-board', title: 'Waiting orphan', state: 'waiting' });
    const progress = await createTask(pool, { board: 'test-board', title: 'Progress orphan', state: 'in-progress' });
    const runsBefore = await listRuns(pool, { taskKey: progress.key });

    const newYaml = `
name: test-board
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

    await applyBoardConfig(pool, newYaml, {
      waiting: 'backlog',
      'in-progress': 'review',
    });

    expect((await getTask(pool, waiting.key))!.state).toBe('backlog');
    expect((await getTask(pool, progress.key))!.state).toBe('review');
    expect(await listRuns(pool, { taskKey: progress.key })).toHaveLength(runsBefore.length);
  });

  it('finishRun rejects pending, terminal, and wrong-worker finishes', async () => {
    const task = await createTask(pool, { board: 'test-board', title: 'Finish conflicts', state: 'backlog' });
    const pendingRun = await createRun(pool, { taskKey: task.key, workflow: 'implement' });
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
    const sameOwnerTask = await createTask(pool, { board: 'test-board', title: 'WOH same owner', state: 'backlog' });
    await claimTask(pool, sameOwnerTask.key, 'worker-a', 3600);
    const sameOwnerRun = await createRun(pool, { taskKey: sameOwnerTask.key, workflow: 'implement' });
    await startRun(pool, sameOwnerRun!.id, 'worker-a');
    await finishRun(pool, sameOwnerRun!.id, { worker: 'worker-a', status: 'waiting_on_human' });
    expect((await getTask(pool, sameOwnerTask.key))!.claimedBy).toBeNull();

    const changedOwnerTask = await createTask(pool, { board: 'test-board', title: 'WOH changed owner', state: 'backlog' });
    await claimTask(pool, changedOwnerTask.key, 'worker-a', 3600);
    const changedOwnerRun = await createRun(pool, { taskKey: changedOwnerTask.key, workflow: 'implement' });
    await startRun(pool, changedOwnerRun!.id, 'worker-a');
    await pool.query(
      `UPDATE tasks SET claimed_by = 'worker-b', lease_expires_at = now() + interval '1 hour' WHERE id = $1`,
      [changedOwnerTask.id]
    );

    await finishRun(pool, changedOwnerRun!.id, { worker: 'worker-a', status: 'waiting_on_human' });
    expect((await getTask(pool, changedOwnerTask.key))!.claimedBy).toBe('worker-b');
  });

  it('concurrent same-name context attachments both succeed with sequential versions', async () => {
    const task = await createTask(pool, { board: 'test-board', title: 'Context race', state: 'backlog' });

    const docs = await Promise.all([
      attachContext(pool, task.key, { name: 'notes.md', content: 'first', createdBy: 'agent-a' }),
      attachContext(pool, task.key, { name: 'notes.md', content: 'second', createdBy: 'agent-b' }),
    ]);

    expect(docs.map((doc) => doc.version).sort((a, b) => a - b)).toEqual([1, 2]);
  });
});
