import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { parseConfig,
  applyProjectConfig, getProjectWorkflow,
  deleteProject, getProject,
  listProjects, listProjectTemplates,
  listProjectOutboxIssues, retryProjectOutboxIssue,
  createProjectWithIntegrations,
  finishRunWorkItem, getRunWorkItem, listEvents,
  upsertExternalWorkItem,
  ConflictError, InvalidTransitionError, NotFoundError, ValidationError,
  type PullRequestPlanner,
} from './index.js';
import {
  addComment,
  attachContext,
  claimNextProjectTask,
  claimProjectTask,
  enqueueDocumentationPublishJob,
  claimPrOpenJobs,
  completeProjectTask,
  createRun,
  createPool,
  createDesignDecision,
  createProject,
  createProjectIntegration,
  createTaskForProject,
  enqueuePrOpenJob,
  finishRun,
  findSimilarTasksSemantically,
  getContext,
  getDesignDecision,
  getProjectIntegrationCredentials,
  getTaskByExternal,
  getProjectTask,
  getRunContextEvidenceSnapshot,
  listDesignDecisions,
  listEnabledProjectIntegrationsByProvider,
  listProjectIntegrations,
  listProjectTasks,
  listRuns,
  listComments,
  markPrOpenJobSucceeded,
  migrate,
  moveProjectTask,
  recordRunDeliveredContext,
  releaseProjectTask,
  searchDocumentation,
  shouldSkipIntegrationTests,
  startRun,
  processSemanticMemoryIndexJobs,
  updateDesignDecision,
  updateProjectIntegration,
  upsertDocumentationDocument,
} from './infra.js';
import { listWorkflowActionRuns } from './workflowActionRuns.js';
import type pg from 'pg';
import type { CapabilityAdapter, EmbeddingProvider } from './index.js';

const DB_URL = process.env['DATABASE_URL'];
const taskRef = (task: { projectId: string; key: string }) => ({
  projectId: task.projectId,
  taskKey: task.key,
});

const VALID_REFINED_SPEC = `# Refined Spec

## Business Objective
Ship a clearer business workflow so product stakeholders can validate intent before engineering starts implementation.

## Users/Stakeholders
Primary users are product managers, domain reviewers, and engineers who need a shared contract before work begins.

## User Stories
As a product manager, I can review the clarified contract so that I know the implementation matches the requested outcome.

## In Scope
The scope covers the task intent, expected user-facing behavior, acceptance criteria, and the handoff into technical clarification.

## Expected Behavior
When clarification succeeds, the task should advance and preserve enough context for the next workflow to start confidently.

## Non-goals
This does not change production deployment, provider credentials, or unrelated integration behavior outside the workflow under test.

## Acceptance Criteria
The task advances to the configured next state and a pending technical clarification run is created for the same task.

## Business Plan
Validate the contract in the current workflow, advance the task, and let the next state trigger the technical clarification agent.

## Inferred Answers/Evidence
The workflow configuration declares the required artifact and the exit target, so the expected behavior is inferable from config.

## Assumptions
The worker reports success honestly and the artifact belongs to the completed business clarification run.

## Rejected Interpretations
The workflow should not remain parked in the business state after a successful run with a valid artifact.

## Residual Risks/Questions
The remaining risk is limited to downstream technical clarification, which is covered by the next pending run.
`;

describe.skipIf(shouldSkipIntegrationTests())('core integration tests', () => {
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
    'pr-open-project',
    'verify-gate-project',
    'outbox-issues-project',
    'repair-trigger-project',
    'decision-gate-project',
    'semantic-memory-project',
    'delivered-context-project',
    'claim-to-queue',
  ];

  beforeEach(async () => {
    // Clean up test data before each test (tasks reference projects without cascade)
    const tasksOfProjects = `SELECT t.id FROM tasks t JOIN projects p ON p.id = t.project_id WHERE p.slug = ANY($1)`;
    await pool.query(`DELETE FROM runs WHERE task_id IN (${tasksOfProjects})`, [TEST_SLUGS]);
    await pool.query(`DELETE FROM comments WHERE task_id IN (${tasksOfProjects})`, [TEST_SLUGS]);
    await pool.query(`DELETE FROM context_docs WHERE task_id IN (${tasksOfProjects})`, [TEST_SLUGS]);
    await pool.query(`DELETE FROM events WHERE project_id IN (SELECT id FROM projects WHERE slug = ANY($1))`, [TEST_SLUGS]);
    await pool.query(`DELETE FROM memory_embedding_jobs WHERE project_id IN (SELECT id FROM projects WHERE slug = ANY($1))`, [TEST_SLUGS]);
    await pool.query(`DELETE FROM tasks WHERE project_id IN (SELECT id FROM projects WHERE slug = ANY($1))`, [TEST_SLUGS]);
    await pool.query(`DELETE FROM projects WHERE slug = ANY($1)`, [TEST_SLUGS]);
    await createProject(pool, { name: 'test-project', config: parseConfig(WORKFLOW_YAML).config! });
  });

  // ---- project deletion cascade ----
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
    const integration = await createProjectIntegration(pool, project.id, {
      provider: 'github_prs',
      config: { repository: 'acme/api' },
    });
    const prJob = await enqueuePrOpenJob(pool, {
      provider: 'github_prs',
      integrationId: integration.id,
      projectId: project.id,
      taskId: task.id,
      runId: run!.id,
      repository: 'acme/api',
      headBranch: `agentboard/${task.key}-deadbeef`,
      headSha: 'deadbeef',
      baseBranch: 'main',
      title: `${task.key}: doomed task`,
      body: 'body',
    });

    const deleted = await deleteProject(pool, project.slug);
    expect(deleted).toBe(true);

    expect(await getProject(pool, project.id)).toBeNull();
    const tasksLeft = await pool.query('SELECT 1 FROM tasks WHERE project_id = $1', [project.id]);
    const runsLeft = await pool.query('SELECT 1 FROM runs WHERE id = $1', [run!.id]);
    const eventsLeft = await pool.query('SELECT 1 FROM events WHERE project_id = $1', [project.id]);
    const prJobsLeft = await pool.query('SELECT 1 FROM pr_open_jobs WHERE id = $1', [prJob.id]);
    expect(tasksLeft.rowCount).toBe(0);
    expect(runsLeft.rowCount).toBe(0);
    expect(eventsLeft.rowCount).toBe(0);
    expect(prJobsLeft.rowCount).toBe(0);

    expect(await deleteProject(pool, 'delete-cascade-project')).toBe(false);
  });

  it('pr open jobs enqueue, claim and mark succeeded', async () => {
    const project = await createProject(pool, {
      name: 'pr-open-project',
      config: parseConfig(WORKFLOW_YAML).config!,
    });
    const task = await createTaskForProject(pool, project.id, { title: 'pr task', actor: 'tester' });
    const run = await createRun(pool, { projectId: project.id, taskKey: task.key, workflow: 'implement' });
    const integration = await createProjectIntegration(pool, project.id, {
      provider: 'github_prs',
      config: { repository: 'acme/api' },
    });
    const branch = `agentboard/${task.key}-cafebabe`;
    const job = await enqueuePrOpenJob(pool, {
      provider: 'github_prs',
      integrationId: integration.id,
      projectId: project.id,
      taskId: task.id,
      runId: run!.id,
      repository: 'acme/api',
      headBranch: branch,
      headSha: 'cafebabe',
      baseBranch: 'main',
      title: `${task.key}: pr task`,
      body: 'body',
    });

    // Re-enqueue for the same (integration, branch) is idempotent.
    const again = await enqueuePrOpenJob(pool, {
      provider: 'github_prs',
      integrationId: integration.id,
      projectId: project.id,
      taskId: task.id,
      runId: run!.id,
      repository: 'acme/api',
      headBranch: branch,
      headSha: 'cafebabe',
      baseBranch: 'main',
      title: `${task.key}: pr task`,
      body: 'body',
    });
    expect(again.id).toBe(job.id);

    const claimed = await claimPrOpenJobs(pool, integration.id);
    expect(claimed.map(j => j.id)).toContain(job.id);
    const claimedJob = claimed.find(j => j.id === job.id)!;
    expect(claimedJob.status).toBe('running');
    expect(claimedJob.headBranch).toBe(branch);

    await markPrOpenJobSucceeded(pool, job.id, { number: 7, url: 'https://github.com/acme/api/pull/7' });
    const row = await pool.query('SELECT status, external_pr_number FROM pr_open_jobs WHERE id = $1', [job.id]);
    expect(row.rows[0]).toMatchObject({ status: 'succeeded', external_pr_number: 7 });

    await deleteProject(pool, project.slug);
  });

  it('indexes semantic memory in Postgres and retrieves docs and similar tasks via pgvector', async () => {
    await pool.query('DELETE FROM memory_embeddings');
    await pool.query('DELETE FROM memory_embedding_jobs');

    const embeddingProvider: EmbeddingProvider = {
      model: 'integration-semantic-test',
      dimensions: 3,
      async embed({ texts }) {
        return texts.map((text) => {
          const normalized = text.toLowerCase();
          if (normalized.includes('oauth')
            || normalized.includes('callback')
            || normalized.includes('redirect')
            || normalized.includes('return_url')) {
            return [1, 0, 0];
          }
          if (normalized.includes('invoice') || normalized.includes('billing')) return [0, 1, 0];
          return [0, 0, 1];
        });
      },
    };

    const project = await createProject(pool, {
      name: 'semantic-memory-project',
      config: parseConfig(WORKFLOW_YAML).config!,
    });
    const integration = await createProjectIntegration(pool, project.id, {
      provider: 'confluence',
      config: { spaceKey: 'ENG' },
    });

    await upsertDocumentationDocument(pool, {
      projectId: project.id,
      integrationId: integration.id,
      externalId: 'auth-runbook',
      spaceKey: 'ENG',
      title: 'Auth callback runbook',
      url: 'https://docs.local/auth',
      bodyMarkdown: 'OAuth callback troubleshooting for redirect loops and return_url handoff.',
    });
    await upsertDocumentationDocument(pool, {
      projectId: project.id,
      integrationId: integration.id,
      externalId: 'billing-runbook',
      spaceKey: 'ENG',
      title: 'Billing runbook',
      url: 'https://docs.local/billing',
      bodyMarkdown: 'Invoice export and billing reconciliation failures.',
    });
    const authTask = await createTaskForProject(pool, project.id, {
      title: 'Fix OAuth return_url handling',
      description: 'OAuth callback should preserve return_url during session handoff.',
      state: 'done',
      actor: 'tester',
    });
    await createTaskForProject(pool, project.id, {
      title: 'Fix billing invoice export',
      description: 'Invoice export should include tax identifiers.',
      state: 'done',
      actor: 'tester',
    });
    const currentTask = await createTaskForProject(pool, project.id, {
      title: 'Login redirect loses return_url',
      description: 'Users lose the return_url after OAuth redirect.',
      actor: 'tester',
    });

    const indexed = await processSemanticMemoryIndexJobs({
      db: pool,
      embeddingProvider,
      limit: 10,
    });
    expect(indexed.indexed).toBeGreaterThanOrEqual(5);
    expect(indexed).toMatchObject({ failed: 0, skipped: 0 });
    const embeddingRows = await pool.query(
      'SELECT count(*)::int AS count FROM memory_embeddings WHERE project_id = $1 AND model = $2',
      [project.id, embeddingProvider.model]
    );
    expect(embeddingRows.rows[0]?.count).toBe(5);

    const docs = await searchDocumentation(pool, project.id, {
      query: 'login redirect return_url',
      limit: 2,
      embeddingProvider,
    });
    expect(docs.map(doc => doc.title)).toEqual(['Auth callback runbook', 'Billing runbook']);
    expect(docs[0]!.score).toBeGreaterThan(docs[1]!.score);

    const similar = await findSimilarTasksSemantically({
      db: pool,
      task: currentTask,
      query: `${currentTask.title}\n${currentTask.description}`,
      limit: 2,
      embeddingProvider,
    });
    expect(similar.map(item => item.id)).toEqual([authTask.id, expect.any(String)]);
    expect(similar[0]!.score).toBeDefined();
    expect(similar[1]!.score).toBeDefined();
    expect(similar[0]!.score!).toBeGreaterThan(similar[1]!.score!);
  });

  it('failed run verification blocks PR-open enqueue and records the verify event', async () => {
    const project = await createProject(pool, {
      name: 'Verify Gate Project',
      config: parseConfig(`
name: verify-gate-project
initial_state: in-progress
done_state: done
policy_gates:
  require_green_verify: true
  target_states: [review]
states:
  in-progress:
    transitions: [review]
  review:
    transitions: [done]
  done: {}
`).config!,
    });
    await createProjectIntegration(pool, project.id, {
      provider: 'github_prs',
      config: { repository: 'acme/api' },
    });
    const task = await createTaskForProject(pool, project.id, {
      title: 'verify gated task',
      state: 'in-progress',
      actor: 'tester',
    });
    const run = await createRun(pool, {
      projectId: project.id,
      taskKey: task.key,
      workflow: 'implement',
    });
    await startRun(pool, run!.id, 'worker-1');

    const prPlanners = [{
      provider: 'github_prs',
      plan: ({ task: planTask, head }: Parameters<PullRequestPlanner['plan']>[0]) => ({
        repository: 'acme/api',
        baseBranch: 'main',
        headBranch: head.branch,
        title: `${planTask.taskKey}: ${planTask.taskTitle}`,
        body: 'body',
      }),
    }];

    await finishRunWorkItem(pool, {
      runId: run!.id,
      taskKey: task.key,
      projectId: project.id,
      worker: 'worker-1',
      status: 'succeeded',
      output: { ok: true },
      artifacts: [],
      comments: [],
      commentPlanners: [],
      prPlanners,
      head: {
        branch: `agentboard/${task.key}-${run!.id}`,
        sha: 'deadbeef',
        remoteUrl: 'https://github.com/acme/api.git',
      },
      verification: {
        passed: false,
        command: 'npm test',
        exitCode: 1,
        timedOut: false,
        stdoutTail: 'stdout',
        stderrTail: 'stderr',
        checks: [{ name: 'unit', passed: false, details: 'failed' }],
      },
    });

    const prJobs = await pool.query('SELECT 1 FROM pr_open_jobs WHERE run_id = $1', [run!.id]);
    expect(prJobs.rowCount).toBe(0);

    const actionRuns = await listWorkflowActionRuns(pool, { runId: run!.id });
    expect(actionRuns).toEqual([]);

    const event = await pool.query(
      `SELECT payload FROM events WHERE type = 'workflow.verify_failed' AND run_id = $1`,
      [run!.id]
    );
    expect(event.rows[0]?.payload).toMatchObject({
      reason: 'verify failed',
      reportedBy: 'worker-1',
      source: 'daemon',
      command: 'npm test',
      exitCode: 1,
      timedOut: false,
      stdoutTail: 'stdout',
      stderrTail: 'stderr',
      checks: [{ name: 'unit', passed: false, details: 'failed' }],
    });

    await deleteProject(pool, project.slug);
  });

  it('auto-advances succeeded runs to exit.to and fires the next state trigger', async () => {
    const project = await createProject(pool, {
      name: 'Auto Advance Project',
      config: parseConfig(`
name: auto-advance-project
initial_state: business
done_state: done
states:
  business:
    on_run_finished:
      actions:
        - type: artifact.validate
          required: [refined-spec.md]
    exit:
      to: technical
  technical:
    on_enter:
      run_workflow: clarify
      agent_profile: technical-clarifier
    transitions: [done]
  done: {}
`).config!,
    });
    const task = await createTaskForProject(pool, project.id, {
      title: 'auto advance task',
      state: 'business',
      actor: 'tester',
    });
    const run = await createRun(pool, {
      projectId: project.id,
      taskKey: task.key,
      workflow: 'clarify',
    });
    await startRun(pool, run!.id, 'worker-1');

    await finishRunWorkItem(pool, {
      runId: run!.id,
      taskKey: task.key,
      projectId: project.id,
      worker: 'worker-1',
      status: 'succeeded',
      artifacts: [{ name: 'refined-spec.md', content: VALID_REFINED_SPEC }],
      comments: [],
      commentPlanners: [],
      prPlanners: [],
    });

    const moved = await getProjectTask(pool, { projectId: project.id, taskKey: task.key });
    expect(moved?.state).toBe('technical');
    const runs = await listRuns(pool, { taskKey: task.key, projectId: project.id });
    expect(runs.some(candidate =>
      candidate.id !== run!.id &&
      candidate.workflow === 'clarify' &&
      candidate.status === 'pending'
    )).toBe(true);

    await deleteProject(pool, project.slug);
  });

  describe('repair trigger', () => {
    it('creates exactly one pending repair run when verification fails and repair is enabled', async () => {
      const project = await createProject(pool, {
        name: 'Repair Trigger Project',
        config: parseConfig(`
name: repair-trigger-project
initial_state: in-progress
done_state: done
states:
  in-progress:
    on_enter:
      run_workflow: repair-implement
    repair:
      enabled: true
      max_attempts: 2
    transitions: [done]
  done: {}
`).config!,
      });
      const task = await createTaskForProject(pool, project.id, {
        title: 'repairable task',
        state: 'in-progress',
        actor: 'tester',
      });
      const run = await createRun(pool, {
        projectId: project.id,
        taskKey: task.key,
        workflow: 'implement',
      });
      await startRun(pool, run!.id, 'worker-1');

      await finishRunWorkItem(pool, {
        runId: run!.id,
        taskKey: task.key,
        projectId: project.id,
        worker: 'worker-1',
        status: 'succeeded',
        output: { ok: true },
        artifacts: [],
        comments: [],
        commentPlanners: [],
        verification: {
          passed: false,
          command: 'npm test',
          exitCode: 1,
          timedOut: false,
          stdoutTail: 'stdout',
          stderrTail: 'stderr',
          checks: [
            { name: 'unit', passed: false, details: 'failed' },
            { name: 'lint', passed: true },
          ],
        },
      });

      const repairRuns = await pool.query<{
        workflow: string;
        dedup_key: string | null;
        status: string;
        workflow_config: Record<string, unknown>;
      }>(
        `SELECT workflow, dedup_key, status, workflow_config
         FROM runs
         WHERE task_id = $1 AND id <> $2 AND dedup_key = $3
         ORDER BY created_at ASC`,
        [task.id, run!.id, `repair:${run!.id}`]
      );
      expect(repairRuns.rowCount).toBe(1);
      expect(repairRuns.rows[0]).toMatchObject({
        workflow: 'repair-implement',
        dedup_key: `repair:${run!.id}`,
        status: 'pending',
      });
      expect(repairRuns.rows[0]!.workflow_config).toMatchObject({
        repair_from: run!.id,
        repair_attempt: 1,
        verification: {
          passed: false,
          exitCode: 1,
          stdoutTail: 'stdout',
          stderrTail: 'stderr',
          failedChecks: [{ name: 'unit', passed: false, details: 'failed' }],
        },
      });

      await deleteProject(pool, project.slug);
    });

    it('emits repair.budget_exhausted without creating a new run at the default maxAttempts', async () => {
      const project = await createProject(pool, {
        name: 'Repair Trigger Project',
        config: parseConfig(`
name: repair-trigger-project
initial_state: in-progress
done_state: done
states:
  in-progress:
    repair:
      enabled: true
    transitions: [done]
  done: {}
`).config!,
      });
      const task = await createTaskForProject(pool, project.id, {
        title: 'exhausted repair task',
        state: 'in-progress',
        actor: 'tester',
      });
      const run = await createRun(pool, {
        projectId: project.id,
        taskKey: task.key,
        workflow: 'implement',
        workflowConfig: { repair_attempt: 3 },
      });
      await startRun(pool, run!.id, 'worker-1');

      await finishRunWorkItem(pool, {
        runId: run!.id,
        taskKey: task.key,
        projectId: project.id,
        worker: 'worker-1',
        status: 'succeeded',
        output: { ok: true },
        artifacts: [],
        comments: [],
        commentPlanners: [],
        verification: {
          passed: false,
          command: 'npm test',
          exitCode: 1,
          timedOut: false,
          stdoutTail: 'stdout',
          stderrTail: 'stderr',
          checks: [{ name: 'unit', passed: false, details: 'failed' }],
        },
      });

      const repairRuns = await pool.query(
        `SELECT 1 FROM runs WHERE task_id = $1 AND id <> $2`,
        [task.id, run!.id]
      );
      expect(repairRuns.rowCount).toBe(0);

      const event = await pool.query(
        `SELECT actor, payload FROM events WHERE type = 'repair.budget_exhausted' AND run_id = $1`,
        [run!.id]
      );
      expect(event.rowCount).toBe(1);
      expect(event.rows[0]).toMatchObject({
        actor: 'system',
        payload: { attempts: 3, maxAttempts: 3 },
      });

      await deleteProject(pool, project.slug);
    });
  });

  it('surfaces dead-lettered outbox jobs and retries them, scoped to the project', async () => {
    const project = await createProject(pool, {
      name: 'outbox-issues-project',
      config: parseConfig(WORKFLOW_YAML).config!,
    });
    const task = await createTaskForProject(pool, project.id, { title: 'pr task', actor: 'tester' });
    const run = await createRun(pool, { projectId: project.id, taskKey: task.key, workflow: 'implement' });
    const integration = await createProjectIntegration(pool, project.id, {
      provider: 'github_prs',
      config: { repository: 'acme/api' },
    });

    // A healthy job still inside its retry budget is NOT an outbox issue.
    const healthy = await enqueuePrOpenJob(pool, {
      provider: 'github_prs',
      integrationId: integration.id,
      projectId: project.id,
      taskId: task.id,
      runId: run!.id,
      repository: 'acme/api',
      headBranch: `agentboard/${task.key}-healthy`,
      headSha: 'aaaaaaa',
      baseBranch: 'main',
      title: `${task.key}: pr task`,
      body: 'body',
    });
    await pool.query(`UPDATE pr_open_jobs SET status = 'failed', attempts = 2, last_error = 'transient' WHERE id = $1`, [healthy.id]);

    // A job that exhausted its retries is a dead-letter.
    const dead = await enqueuePrOpenJob(pool, {
      provider: 'github_prs',
      integrationId: integration.id,
      projectId: project.id,
      taskId: task.id,
      runId: run!.id,
      repository: 'acme/api',
      headBranch: `agentboard/${task.key}-dead`,
      headSha: 'bbbbbbb',
      baseBranch: 'main',
      title: `${task.key}: pr task`,
      body: 'body',
    });
    await pool.query(`UPDATE pr_open_jobs SET status = 'failed', attempts = 5, last_error = 'permanent boom' WHERE id = $1`, [dead.id]);
    const memoryDead = await pool.query<{ id: string }>(
      `UPDATE memory_embedding_jobs
       SET reason = 'changed', status = 'failed', attempts = 5, last_error = 'embedding boom'
       WHERE project_id = $1 AND source_type = 'task' AND source_id = $2
       RETURNING id`,
      [project.id, task.id]
    );
    const memoryJobId = memoryDead.rows[0]!.id;
    const docsIntegration = await createProjectIntegration(pool, project.id, {
      provider: 'confluence',
      config: { publish: { spaceKey: 'ENG' } },
    });
    const docsDead = await enqueueDocumentationPublishJob(pool, {
      projectId: project.id,
      integrationId: docsIntegration.id,
      runId: run!.id,
      taskId: task.id,
      artifactName: 'adr.md',
      artifactContent: '# ADR',
      artifactMimeType: 'text/markdown',
      publishKey: 'docs:test:adr',
      title: 'ADR test',
      spaceKey: 'ENG',
      parentId: 'parent-docs',
      labels: ['adr'],
    });
    await pool.query(
      `UPDATE documentation_publish_jobs
       SET status = 'failed', attempts = 5, last_error = 'publish boom'
       WHERE id = $1`,
      [docsDead.id]
    );

    const issues = await listProjectOutboxIssues(pool, { projectId: project.id });
    expect(issues.map(i => i.id)).toContain(dead.id);
    expect(issues.map(i => i.id)).toContain(memoryJobId);
    expect(issues.map(i => i.id)).toContain(docsDead.id);
    expect(issues.map(i => i.id)).not.toContain(healthy.id);
    const issue = issues.find(i => i.id === dead.id)!;
    expect(issue).toMatchObject({
      kind: 'pr_open',
      projectId: project.id,
      provider: 'github_prs',
      integrationId: integration.id,
      taskId: task.id,
      attempts: 5,
      lastError: 'permanent boom',
    });
    expect(issues.find(i => i.id === memoryJobId)).toMatchObject({
      kind: 'semantic_memory',
      projectId: project.id,
      provider: null,
      integrationId: null,
      taskId: null,
      attempts: 5,
      lastError: 'embedding boom',
    });
    expect(issues.find(i => i.id === docsDead.id)).toMatchObject({
      kind: 'documentation_publish',
      projectId: project.id,
      provider: 'confluence',
      integrationId: docsIntegration.id,
      taskId: task.id,
      attempts: 5,
      lastError: 'publish boom',
    });

    // Retrying from a foreign project must not touch the job.
    const other = await createProject(pool, {
      name: 'pr-open-project',
      config: parseConfig(WORKFLOW_YAML).config!,
    });
    await expect(
      retryProjectOutboxIssue(pool, { projectId: other.id, kind: 'pr_open', jobId: dead.id })
    ).rejects.toBeInstanceOf(NotFoundError);

    const retried = await retryProjectOutboxIssue(pool, {
      projectId: project.id,
      kind: 'pr_open',
      jobId: dead.id,
      actor: 'admin',
    });
    expect(retried).toMatchObject({ id: dead.id, attempts: 0 });

    const row = await pool.query(`SELECT status, attempts, last_error FROM pr_open_jobs WHERE id = $1`, [dead.id]);
    expect(row.rows[0]).toMatchObject({ status: 'pending', attempts: 0, last_error: null });
    const retriedMemory = await retryProjectOutboxIssue(pool, {
      projectId: project.id,
      kind: 'semantic_memory',
      jobId: memoryJobId,
      actor: 'admin',
    });
    expect(retriedMemory).toMatchObject({ id: memoryJobId, attempts: 0 });

    const memoryRow = await pool.query(`SELECT status, attempts, last_error FROM memory_embedding_jobs WHERE id = $1`, [memoryJobId]);
    expect(memoryRow.rows[0]).toMatchObject({ status: 'pending', attempts: 0, last_error: null });
    const retriedDocs = await retryProjectOutboxIssue(pool, {
      projectId: project.id,
      kind: 'documentation_publish',
      jobId: docsDead.id,
      actor: 'admin',
    });
    expect(retriedDocs).toMatchObject({ id: docsDead.id, attempts: 0 });

    const docsRow = await pool.query(
      `SELECT status, attempts, last_error FROM documentation_publish_jobs WHERE id = $1`,
      [docsDead.id]
    );
    expect(docsRow.rows[0]).toMatchObject({ status: 'pending', attempts: 0, last_error: null });

    const event = await pool.query(
      `SELECT actor, payload FROM events WHERE type = 'outbox.issue_retried' AND project_id = $1`,
      [project.id]
    );
    expect(event.rows[0]?.actor).toBe('admin');
    expect(event.rows.map(row => row.payload)).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'pr_open', jobId: dead.id }),
      expect.objectContaining({ kind: 'semantic_memory', jobId: memoryJobId }),
      expect.objectContaining({ kind: 'documentation_publish', jobId: docsDead.id }),
    ]));

    // Once reset, it is no longer a dead-letter.
    expect((await listProjectOutboxIssues(pool, { projectId: project.id })).map(i => i.id)).not.toContain(dead.id);
    expect((await listProjectOutboxIssues(pool, { projectId: project.id })).map(i => i.id)).not.toContain(memoryJobId);
    expect((await listProjectOutboxIssues(pool, { projectId: project.id })).map(i => i.id)).not.toContain(docsDead.id);

    await deleteProject(pool, project.slug);
    await deleteProject(pool, other.slug);
  });

  it('reclaims orphaned running outbox jobs after the stale interval, but not fresh ones', async () => {
    const project = await createProject(pool, {
      name: 'outbox-issues-project',
      config: parseConfig(WORKFLOW_YAML).config!,
    });
    const task = await createTaskForProject(pool, project.id, { title: 'pr task', actor: 'tester' });
    const run = await createRun(pool, { projectId: project.id, taskKey: task.key, workflow: 'implement' });
    const integration = await createProjectIntegration(pool, project.id, {
      provider: 'github_prs',
      config: { repository: 'acme/api' },
    });
    const mkJob = (suffix: string) => enqueuePrOpenJob(pool, {
      provider: 'github_prs',
      integrationId: integration.id,
      projectId: project.id,
      taskId: task.id,
      runId: run!.id,
      repository: 'acme/api',
      headBranch: `agentboard/${task.key}-${suffix}`,
      headSha: suffix,
      baseBranch: 'main',
      title: `${task.key}: pr task`,
      body: 'body',
    });

    const stale = await mkJob('stale01');
    const fresh = await mkJob('fresh01');
    // A crashed worker leaves the job 'running'. Stale one is well past the interval; fresh one is not.
    await pool.query(`UPDATE pr_open_jobs SET status = 'running', attempts = 1, updated_at = now() - interval '20 minutes' WHERE id = $1`, [stale.id]);
    await pool.query(`UPDATE pr_open_jobs SET status = 'running', attempts = 1, updated_at = now() WHERE id = $1`, [fresh.id]);

    const claimed = await claimPrOpenJobs(pool, integration.id);
    const claimedIds = claimed.map(j => j.id);
    expect(claimedIds).toContain(stale.id);
    expect(claimedIds).not.toContain(fresh.id);
    expect(claimed.find(j => j.id === stale.id)!.attempts).toBe(2);

    await deleteProject(pool, project.slug);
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
    const template = templates.find(t => t.key === 'software-team');
    expect(template!.defaultConfig.initialState).toBe('intake');
    expect(template!.defaultConfig.states['clarify-business']?.onRunFinished?.actions).toEqual([
      { type: 'artifact.validate', required: ['refined-spec.md'] },
    ]);
    expect(template!.defaultConfig.states['clarify-business']?.onEnter?.workflowConfig?.['output_contract']).toEqual([
      'business objective',
      'users/stakeholders',
      'user stories',
      'in scope',
      'expected behavior',
      'non-goals',
      'acceptance criteria',
      'business plan',
      'inferred answers/evidence',
      'assumptions',
      'rejected interpretations',
      'residual risks/questions',
    ]);
    expect(template!.defaultConfig.states['clarify-business']?.exit).toEqual({
      to: 'clarify-technical',
    });
    expect(template!.defaultConfig.states['clarify-technical']?.onRunFinished?.actions).toEqual([
      {
        type: 'artifact.validate',
        required: ['tech-spec.md', 'acceptance.json'],
        acceptance: ['acceptance.json'],
      },
    ]);
    expect(template!.defaultConfig.states['clarify-technical']?.exit).toEqual({
      to: 'ready-to-develop',
    });
    expect(template!.defaultConfig.states['ready-to-develop']?.onEnter?.claimTo).toBe('in-progress');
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

  describe('decision.check transition gate', () => {
    async function createDecisionGateProject(actions: string) {
      return createProject(pool, {
        name: 'Decision Gate Project',
        config: parseConfig(`
name: decision-gate-project
initial_state: backlog
done_state: done
states:
  backlog:
    on_enter:
      actions:
${actions}
    transitions: [review]
  review:
    transitions: [done]
  done: {}
`).config!,
      });
    }

    it('keeps default warning mode non-blocking and records missing areas', async () => {
      const project = await createDecisionGateProject(`
        - type: decision.check
          areas: [security]
`);
      const task = await createTaskForProject(pool, project.id, {
        title: 'warning-only decision gate',
        state: 'backlog',
      });

      const moved = await moveProjectTask(pool, project.id, task.key, 'review', 'tester');
      expect(moved.state).toBe('review');

      const event = await pool.query(
        `SELECT payload FROM events
         WHERE type = 'decision.check_warning' AND task_id = $1
         ORDER BY id DESC
         LIMIT 1`,
        [task.id]
      );
      expect(event.rows[0]?.payload).toMatchObject({
        mode: 'warn',
        from: 'backlog',
        to: 'review',
        missingAreas: ['security'],
      });
    });

    it('blocks a transition when block mode lacks accepted ADR coverage', async () => {
      const project = await createDecisionGateProject(`
        - type: decision.check
          mode: block
          areas: [security]
`);
      const task = await createTaskForProject(pool, project.id, {
        title: 'blocked decision gate',
        state: 'backlog',
      });

      await expect(
        moveProjectTask(pool, project.id, task.key, 'review', 'tester')
      ).rejects.toBeInstanceOf(InvalidTransitionError);
      expect((await getProjectTask(pool, taskRef(task)))?.state).toBe('backlog');

      const event = await pool.query(
        `SELECT payload FROM events
         WHERE type = 'decision.check_blocked' AND task_id = $1
         ORDER BY id DESC
         LIMIT 1`,
        [task.id]
      );
      expect(event.rows[0]?.payload).toMatchObject({
        mode: 'block',
        from: 'backlog',
        to: 'review',
        missingAreas: ['security'],
      });
    });

    it('allows block mode when an accepted ADR covers the required area', async () => {
      const project = await createDecisionGateProject(`
        - type: decision.check
          mode: block
          areas: [security]
`);
      await createDesignDecision(pool, project.id, {
        key: 'adr-security',
        title: 'Security gate decision',
        status: 'accepted',
        decisionType: 'security',
        areaKeys: ['security'],
      });
      const task = await createTaskForProject(pool, project.id, {
        title: 'covered decision gate',
        state: 'backlog',
      });

      const moved = await moveProjectTask(pool, project.id, task.key, 'review', 'tester');
      expect(moved.state).toBe('review');
      const blocked = await pool.query(
        `SELECT 1 FROM events WHERE type = 'decision.check_blocked' AND task_id = $1`,
        [task.id]
      );
      expect(blocked.rowCount).toBe(0);
    });

    it('reports all missing areas for blocking decision checks', async () => {
      const project = await createDecisionGateProject(`
        - type: decision.check
          mode: block
          areas: [security, operations]
`);
      const task = await createTaskForProject(pool, project.id, {
        title: 'multi-area decision gate',
        state: 'backlog',
      });

      await expect(
        moveProjectTask(pool, project.id, task.key, 'review', 'tester')
      ).rejects.toThrow('security, operations');

      const event = await pool.query(
        `SELECT payload FROM events
         WHERE type = 'decision.check_blocked' AND task_id = $1
         ORDER BY id DESC
         LIMIT 1`,
        [task.id]
      );
      expect(event.rows[0]?.payload?.missingAreas).toEqual(['security', 'operations']);
    });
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

  it('claimNext moves queue items through claim_to while preserving the lease', async () => {
    const project = await createProject(pool, {
      name: 'Claim To Queue',
      config: {
        name: 'claim-to',
        initialState: 'ready-to-develop',
        doneState: 'done',
        states: {
          'ready-to-develop': {
            onEnter: { mode: 'queue', workers: ['agent'], claimTo: 'in-progress' },
            transitions: ['in-progress'],
          },
          'in-progress': { transitions: ['done'] },
          done: {},
        },
      },
    });
    const task = await createTaskForProject(pool, project.id, { title: 'Claim starts implementation', state: 'ready-to-develop' });

    const claimed = await claimNextProjectTask(pool, project.slug, 'ready-to-develop', 'worker-claim', 3600, 'attended-cli');

    expect(claimed).toMatchObject({
      id: task.id,
      state: 'in-progress',
      claimedBy: 'worker-claim',
    });
    expect(claimed!.leaseExpiresAt).not.toBeNull();

    const events = await pool.query<{ type: string; payload: Record<string, unknown> }>(
      `SELECT type, payload
       FROM events
       WHERE task_id = $1 AND type IN ('task.state_changed', 'task.claimed')
       ORDER BY occurred_at, id`,
      [task.id],
    );
    expect(events.rows.map(row => row.type)).toEqual(['task.state_changed', 'task.claimed']);
    expect(events.rows[0]!.payload).toMatchObject({
      from: 'ready-to-develop',
      to: 'in-progress',
      reason: 'claim',
    });
  });

  // ---- claimNext returns null on empty queue ----
  it('claimNext returns null when queue is empty', async () => {
    const result = await claimNextProjectTask(pool, 'test-project', 'backlog', 'worker-1');
    expect(result).toBeNull();
  });

  it('claimNext can filter for auto-implement tasks', async () => {
    await createTaskForProject(pool, 'test-project', {
      title: 'Manual task',
      state: 'backlog',
      metadata: {},
    });
    const automated = await createTaskForProject(pool, 'test-project', {
      title: 'Auto task',
      state: 'backlog',
      metadata: {
        automation: {
          autoImplement: true,
          source: { provider: 'jira', kind: 'label', value: 'agentboard:auto-implement' },
        },
      },
    });

    const claimed = await claimNextProjectTask(
      pool,
      'test-project',
      'backlog',
      'worker-auto',
      3600,
      undefined,
      undefined,
      { automation: { autoImplement: true } },
    );

    expect(claimed).not.toBeNull();
    expect(claimed!.id).toBe(automated.id);
    expect(claimed!.claimedBy).toBe('worker-auto');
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

  it('external work sync stores only automation metadata', async () => {
    const existing = await createTaskForProject(pool, 'test-project', {
      title: 'Synced Jira task',
      state: 'backlog',
      externalProvider: 'jira',
      externalId: 'AB-77',
      metadata: {
        automation: {
          autoImplement: true,
          source: { provider: 'jira', kind: 'label', value: 'agentboard:auto-implement' },
        },
      },
    });

    const replaced = await upsertExternalWorkItem(pool, {
      provider: 'jira',
      externalId: 'AB-77',
      title: 'Synced Jira task',
      scope: {
        projectId: existing.projectId,
        projectSlug: 'test-project',
        initialState: 'backlog',
      },
      actor: 'jira-sync',
      metadata: {
        automation: {
          autoImplement: true,
          source: { provider: 'jira', kind: 'label', value: 'custom:auto-implement' },
        },
      },
    });
    expect(replaced.task.metadata).toEqual({
      automation: {
        autoImplement: true,
        source: { provider: 'jira', kind: 'label', value: 'custom:auto-implement' },
      },
    });

    const cleared = await upsertExternalWorkItem(pool, {
      provider: 'jira',
      externalId: 'AB-77',
      title: 'Synced Jira task',
      scope: {
        projectId: existing.projectId,
        projectSlug: 'test-project',
        initialState: 'backlog',
      },
      actor: 'jira-sync',
    });
    expect(cleared.task.metadata).toEqual({});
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

  it('clarify resume reuses context evidence snapshot when only comments changed', async () => {
    const task = await createTaskForProject(pool, 'test-project', { title: 'Resume cache task', state: 'backlog' });
    await attachContext(pool, taskRef(task), {
      name: 'requirements.md',
      content: 'Stable requirement context',
      createdBy: 'alice',
    });
    const run = await createRun(pool, {
      projectId: task.projectId,
      taskKey: task.key,
      workflow: 'clarify',
      workflowConfig: {},
    });
    expect(run).not.toBeNull();

    await getRunWorkItem(pool, {
      runId: run!.id,
      taskKey: task.key,
      projectId: task.projectId,
      actor: 'runner-1',
      contextProviders: [],
    });
    const originalSnapshot = await getRunContextEvidenceSnapshot(pool, run!.id);
    expect(originalSnapshot?.metadata['stableContextHash']).toEqual(expect.any(String));

    await pool.query(`UPDATE runs SET status = 'waiting_on_human' WHERE id = $1`, [run!.id]);
    await addComment(pool, taskRef(task), {
      author: 'human-user',
      body: 'Here is my answer',
      externalId: 'jira-comment-resume-cache-1',
    });

    const runs = await listRuns(pool, taskRef(task));
    const resumeRun = runs.find(candidate => candidate.id !== run!.id);
    expect(resumeRun).toBeDefined();
    const workItem = await getRunWorkItem(pool, {
      runId: resumeRun!.id,
      taskKey: task.key,
      projectId: task.projectId,
      actor: 'runner-1',
      contextProviders: [],
    });

    const resumeSnapshot = await getRunContextEvidenceSnapshot(pool, resumeRun!.id);
    expect(resumeSnapshot?.metadata['reusedFromRunId']).toBe(run!.id);
    expect(resumeSnapshot?.metadata['stableContextHash']).toBe(originalSnapshot?.metadata['stableContextHash']);
    expect(resumeSnapshot?.evidence).toEqual(originalSnapshot?.evidence);
    expect(workItem.comments.some(comment => comment.body === 'Here is my answer')).toBe(true);
  });

  it('clarify resume invalidates context evidence snapshot when stable context changes', async () => {
    const task = await createTaskForProject(pool, 'test-project', { title: 'Resume invalidation task', state: 'backlog' });
    await attachContext(pool, taskRef(task), {
      name: 'requirements.md',
      content: 'Stable requirement context v1',
      createdBy: 'alice',
    });
    const run = await createRun(pool, {
      projectId: task.projectId,
      taskKey: task.key,
      workflow: 'clarify',
      workflowConfig: {},
    });
    expect(run).not.toBeNull();

    await getRunWorkItem(pool, {
      runId: run!.id,
      taskKey: task.key,
      projectId: task.projectId,
      actor: 'runner-1',
      contextProviders: [],
    });
    const originalSnapshot = await getRunContextEvidenceSnapshot(pool, run!.id);
    expect(originalSnapshot?.metadata['stableContextHash']).toEqual(expect.any(String));

    await pool.query(`UPDATE runs SET status = 'waiting_on_human' WHERE id = $1`, [run!.id]);
    await attachContext(pool, taskRef(task), {
      name: 'requirements.md',
      content: 'Stable requirement context v2',
      createdBy: 'alice',
    });
    await addComment(pool, taskRef(task), {
      author: 'human-user',
      body: 'Here is my answer after context changed',
      externalId: 'jira-comment-resume-cache-2',
    });

    const runs = await listRuns(pool, taskRef(task));
    const resumeRun = runs.find(candidate => candidate.id !== run!.id);
    expect(resumeRun).toBeDefined();
    await getRunWorkItem(pool, {
      runId: resumeRun!.id,
      taskKey: task.key,
      projectId: task.projectId,
      actor: 'runner-1',
      contextProviders: [],
    });

    const resumeSnapshot = await getRunContextEvidenceSnapshot(pool, resumeRun!.id);
    expect(resumeSnapshot?.metadata['reusedFromRunId']).toBeUndefined();
    expect(resumeSnapshot?.metadata['stableContextHash']).not.toBe(originalSnapshot?.metadata['stableContextHash']);
    const invalidationEvents = await listEvents(pool, {
      projectId: task.projectId,
      taskKey: task.key,
      type: 'context.resume_cache_invalidated',
    });
    expect(invalidationEvents.at(-1)?.payload).toMatchObject({
      resumeFrom: run!.id,
      reason: 'stable_context_changed',
    });
  });

  it('records the exact delivered context on the run evidence snapshot', async () => {
    const project = await createProject(pool, {
      name: 'delivered-context-project',
      config: parseConfig(WORKFLOW_YAML).config!,
    });
    const task = await createTaskForProject(pool, project.id, {
      title: 'Persist delivered context',
      description: 'Need the exact rendered context for audit.',
      actor: 'tester',
    });
    const run = await createRun(pool, { projectId: project.id, taskKey: task.key, workflow: 'implement' });
    expect(run).not.toBeNull();

    await getRunWorkItem(pool, {
      runId: run!.id,
      taskKey: task.key,
      projectId: project.id,
      actor: 'tester',
      contextProviders: [],
    });
    await startRun(pool, run!.id, 'worker-1');

    const renderedContext = '# Context\nExact payload for worker';
    const snapshot = await recordRunDeliveredContext(pool, {
      runId: run!.id,
      worker: 'worker-1',
      renderedContext,
    });

    expect(snapshot.renderedContext).toBe(renderedContext);
    expect(snapshot.renderedContextHash).toHaveLength(64);
    expect(snapshot.renderedContextBytes).toBe(Buffer.byteLength(renderedContext, 'utf8'));
    expect(snapshot.renderedContextTokensEstimate).toBeGreaterThan(0);
    expect(snapshot.renderedContextRecordedAt).not.toBeNull();

    const persisted = await getRunContextEvidenceSnapshot(pool, run!.id);
    expect(persisted?.renderedContext).toBe(renderedContext);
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
  it('adding comment twice with the same external_id does not create a second resume run', async () => {
    const task = await createTaskForProject(pool, 'test-project', { title: 'Dedup comment', state: 'backlog' });
    const run = await createRun(pool, {
      projectId: task.projectId,
      taskKey: task.key,
      workflow: 'clarify',
    });
    expect(run).not.toBeNull();
    await pool.query(
      `UPDATE runs SET status = 'waiting_on_human' WHERE id = $1`,
      [run!.id]
    );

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

    const runs = await listRuns(pool, taskRef(task));
    expect(runs).toHaveLength(2);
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
