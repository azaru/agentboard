import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import {
  AdapterProviderSummarySchema,
  ClarificationThreadProjectionSchema,
  ContextResponseSchema,
  DesignDecisionSchema,
  DocumentationDocumentSchema,
  DocumentationSearchResultSchema,
  DocumentationSyncIssueSchema,
  OutboxIssueSchema,
  PendingRunSchema,
  ProjectEventSchema,
  ProjectCreateInputSchema,
  ProjectCreateResponseSchema,
  ProjectDashboardSchema,
  ProjectIntegrationCatalogResultSchema,
  ProjectIntegrationCreateInputSchema,
  ProjectIntegrationDiscoveryResultSchema,
  ProjectIntegrationSchema,
  ProjectIntegrationUpdateInputSchema,
  ProjectSummarySchema,
  ProjectTaskDetailSchema,
  ProjectTemplateSchema,
  RunEvidenceSummarySchema,
  RunEvidenceSnapshotSchema,
} from '@agentboard/contracts';
import { describe, expect, it, vi } from 'vitest';

describe('public dashboard UI', () => {
  it('refreshes the dashboard from the project-scoped SSE stream only while the dashboard tab is active', async () => {
    const harness = loadPublicAppHarness();
    const hooks = harness.context.__agentboardTestHooks;
    hooks.state.token = 'token-1';
    hooks.state.projects = [{ id: 'project-1', slug: 'api-project', name: 'API Project' }];
    hooks.state.projectKey = 'api-project';
    hooks.state.activeTab = 'dashboard';

    await hooks.loadDashboard(true);

    expect(harness.fetch).toHaveBeenCalledWith(
      '/v1/projects/project-1/dashboard?windowDays=30',
      { headers: { Authorization: 'Bearer token-1' } },
    );
    expect(harness.eventSources).toHaveLength(1);
    expect(harness.eventSources[0]?.url).toBe('/v1/events/stream?project=project-1&token=token-1');

    await harness.eventSources[0]!.onmessage({ lastEventId: '42' });

    expect(harness.fetch).toHaveBeenCalledTimes(2);
    expect(hooks.state.dashboardLastEventId).toBe('42');
    expect(harness.eventSources).toHaveLength(1);

    hooks.state.activeTab = 'runs';
    await harness.eventSources[0]!.onmessage({ lastEventId: '43' });

    expect(hooks.state.dashboardLastEventId).toBe('43');
    expect(harness.fetch).toHaveBeenCalledTimes(2);
  });

  it('does not open the events stream without a selected project', async () => {
    const harness = loadPublicAppHarness();
    const hooks = harness.context.__agentboardTestHooks;
    hooks.state.token = 'token-1';
    hooks.state.projects = [];
    hooks.state.projectKey = '';

    await hooks.loadEvents();

    expect(harness.fetch).not.toHaveBeenCalled();
    expect(harness.eventSources).toHaveLength(0);
    expect(harness.elements.get('events-log')?.innerHTML).toContain('Select a project');
  });

  it('loads and streams events for the selected project only', async () => {
    const backfillEvent = ProjectEventSchema.parse({
      id: '7',
      occurredAt: '2026-07-01T09:00:00.000Z',
      type: 'task.created',
      projectId: 'project-1',
      taskId: 'task-1',
      runId: null,
      actor: 'adapter:jira',
      payload: {
        taskKey: '42',
        title: 'Implement events contract rendering',
      },
    });
    const sseEvent = ProjectEventSchema.parse({
      id: '8',
      occurredAt: '2026-07-01T09:05:00.000Z',
      type: 'task.state_changed',
      projectId: 'project-1',
      taskId: 'task-1',
      runId: 'run-1',
      actor: 'runner-a',
      payload: {
        from: 'queued',
        to: 'in-progress',
      },
    });
    const harness = loadPublicAppHarness();
    const hooks = harness.context.__agentboardTestHooks;
    hooks.state.token = 'token-1';
    hooks.state.projects = [{ id: 'project-1', slug: 'api-project', name: 'API Project' }];
    hooks.state.projectKey = 'api-project';
    harness.fetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => [backfillEvent],
    } as never);

    await hooks.loadEvents();

    expect(harness.fetch).toHaveBeenCalledWith(
      '/v1/events?since=0&project=project-1',
      { headers: { Authorization: 'Bearer token-1' } },
    );
    expect(harness.eventSources).toHaveLength(1);
    expect(harness.eventSources[0]?.url).toBe('/v1/events/stream?project=project-1&token=token-1&since=7');
    expect(hooks.state.lastEventId).toBe('7');

    await harness.eventSources[0]!.onmessage({ data: JSON.stringify(sseEvent) });

    expect(hooks.state.lastEventId).toBe('8');
    const eventsLog = getElement(harness.elements, 'events-log');
    expect(eventsLog.innerHTML).toContain('7');
    expect(eventsLog.innerHTML).toContain('task.created');
    expect(eventsLog.innerHTML).toContain('adapter:jira');
    expect(eventsLog.innerHTML).toContain('&quot;taskKey&quot;:&quot;42&quot;');
    expect(eventsLog.innerHTML).toContain('8');
    expect(eventsLog.innerHTML).toContain('task.state_changed');
    expect(eventsLog.innerHTML).toContain('runner-a');
    expect(eventsLog.innerHTML).toContain('&quot;to&quot;:&quot;in-progress&quot;');
  });

  it('loads the Runs tab from the canonical pending-run contract', async () => {
    const runs = [
      PendingRunSchema.parse({
        id: 'run-123456789',
        taskId: 'task-1',
        task: {
          projectId: 'project-1',
          key: '42',
        },
        workflow: 'implement',
        workflowConfig: {
          verifyCommand: 'pnpm test',
        },
        status: 'running',
        dedupKey: 'task-1:implement',
        worker: 'runner-a',
        output: {
          branch: 'agentboard/42-run',
        },
        error: 'verify failed because contract check did not pass',
        startedAt: '2026-07-01T09:30:00.000Z',
        finishedAt: null,
        createdAt: '2026-07-01T09:25:00.000Z',
      }),
      PendingRunSchema.parse({
        id: 'run-987654321',
        taskId: 'task-2',
        task: {
          projectId: 'project-1',
          key: '43',
        },
        workflow: 'clarify',
        workflowConfig: {},
        status: 'waiting_on_human',
        worker: null,
        output: {},
        error: null,
        startedAt: null,
        finishedAt: null,
        createdAt: '2026-07-01T09:40:00.000Z',
      }),
    ];
    const fetch = vi.fn(async (url: string) => {
      if (url === '/v1/runs') return jsonOk(runs);
      throw new Error('Unexpected fetch: ' + url);
    });
    const harness = loadPublicAppHarness({ fetch });
    const hooks = harness.context.__agentboardTestHooks;
    hooks.state.token = 'token-1';

    await hooks.loadRuns();

    expect(fetch).toHaveBeenCalledWith('/v1/runs', {
      headers: { Authorization: 'Bearer token-1' },
    });
    expect(harness.context.setTimeout).toHaveBeenCalledWith(expect.any(Function), 5000);

    const runsTable = getElement(harness.elements, 'runs-tbody');
    expect(runsTable.innerHTML).toContain('run-1234');
    expect(runsTable.innerHTML).toContain('42');
    expect(runsTable.innerHTML).toContain('implement');
    expect(runsTable.innerHTML).toContain('running');
    expect(runsTable.innerHTML).toContain('runner-a');
    expect(runsTable.innerHTML).toContain('verify failed because contract check did not pass');
    expect(runsTable.innerHTML).toContain('&quot;verifyCommand&quot;: &quot;pnpm test&quot;');
    expect(runsTable.innerHTML).toContain('run-9876');
    expect(runsTable.innerHTML).toContain('waiting_on_human');
  });

  it('loads the Config tab from the canonical project workflow read model', async () => {
    const project = ProjectSummarySchema.parse({
      id: 'project-1',
      slug: 'api-project',
      name: 'API Project',
      templateKey: 'software-team',
      configYaml: [
        'name: software-team',
        'initial_state: backlog',
        'done_state: done',
      ].join('\n'),
      config: {
        initialState: 'backlog',
        doneState: 'done',
        states: {
          backlog: {
            onEnter: {
              mode: 'queue',
              workers: ['human', 'agent'],
              claimTo: 'in-progress',
            },
            transitions: ['in-progress'],
          },
          'in-progress': {
            onEnter: {
              runWorkflow: 'implement',
              agentProfile: 'codex-cli',
            },
            exit: {
              to: 'review',
              requires: 'human_approve',
            },
            transitions: ['review'],
          },
          done: {},
        },
      },
    });
    const fetch = vi.fn(async (url: string) => {
      if (url === '/v1/projects/project-1') return jsonOk(project);
      throw new Error('Unexpected fetch: ' + url);
    });
    const harness = loadPublicAppHarness({ fetch });
    const hooks = harness.context.__agentboardTestHooks;
    hooks.state.token = 'token-1';
    hooks.state.projects = [{ id: project.id, slug: project.slug, name: project.name }];
    hooks.state.projectKey = project.slug;

    await hooks.loadConfig();

    expect(fetch).toHaveBeenCalledWith('/v1/projects/project-1', {
      headers: { Authorization: 'Bearer token-1' },
    });
    expect(harness.elements.get('config-yaml')?.textContent).toContain('initial_state: backlog');
    const stateList = getElement(harness.elements, 'state-list');
    expect(stateList.innerHTML).toContain('backlog');
    expect(stateList.innerHTML).toContain('INITIAL');
    expect(stateList.innerHTML).toContain('mode: <span>queue</span> [human, agent]');
    expect(stateList.innerHTML).toContain('transitions: <span>in-progress</span>');
    expect(stateList.innerHTML).toContain('in-progress');
    expect(stateList.innerHTML).toContain('workflow: <span>implement</span>');
    expect(stateList.innerHTML).toContain('requires: <span>human_approve</span>');
    expect(stateList.innerHTML).toContain('done');
    expect(stateList.innerHTML).toContain('DONE');
  });

  it('renders canonical dashboard contract fields across the served /ui dashboard sections', async () => {
    const harness = loadPublicAppHarness({
      dashboard: dashboardFixture({
        metrics: {
          runsTotal: 12,
          runToPrRate: 2 / 3,
          verifyPassRate: 5 / 6,
          reopens: 1,
          waitingOnHumanAge: {
            openCount: 2,
            p50Seconds: 1800,
            p95Seconds: 5400,
          },
        },
        taskStateCounts: [
          { state: 'ready-to-develop', count: 3 },
          { state: 'review', count: 1 },
        ],
        openClarifications: [
          {
            projectId: 'project-1',
            taskId: 'task-1',
            taskKey: '42',
            taskTitle: 'Clarify sync ownership',
            state: 'clarify-business',
            threadId: 'thread-1',
            openedRunId: 'run-open-1',
            runId: 'run-open-1',
            workflow: 'clarify',
            question: 'Which provider should own the sync?',
            audience: 'human',
            requiredRole: 'pm',
            expectedOwner: 'product',
            openedAt: '2026-06-30T07:00:00.000Z',
            ageSeconds: 7200,
            warnAfterSeconds: 3600,
            escalateAfterSeconds: 10800,
            warnAt: '2026-06-30T08:00:00.000Z',
            escalateAt: '2026-06-30T10:00:00.000Z',
            status: 'warned',
            notifyComment: true,
            notifyMessage: 'Waiting on PM input',
          },
        ],
        recentRuns: [
          {
            id: 'run-123456789',
            taskKey: '42',
            workflow: 'implement',
            status: 'failed',
            worker: 'runner-a',
            agentProfile: 'codex-cli',
            error: 'verify failed',
            createdAt: '2026-06-30T08:30:00.000Z',
            finishedAt: '2026-06-30T08:45:00.000Z',
          },
        ],
        verifyFailures: [
          {
            id: 'event-1',
            taskId: 'task-1',
            runId: 'run-123456789',
            occurredAt: '2026-06-30T08:45:00.000Z',
            actor: 'runner-a',
            payload: {
              command: 'pnpm test',
              trust: 'self_reported',
            },
          },
        ],
        outboxIssues: [
          {
            id: 'job-1',
            kind: 'pr_open',
            projectId: 'project-1',
            provider: 'github_prs',
            integrationId: 'integration-1',
            taskId: 'task-1',
            attempts: 5,
            lastError: '422 already exists',
            createdAt: '2026-06-30T08:00:00.000Z',
            updatedAt: '2026-06-30T08:40:00.000Z',
          },
        ],
        syncIssues: [
          {
            id: 'sync-1',
            projectId: 'project-1',
            integrationId: 'integration-1',
            externalId: 'DOC-123',
            sourceType: 'documentation',
            severity: 'warning',
            message: 'Outdated upstream revision',
            details: { provider: 'confluence' },
            lastSeenAt: '2026-06-30T08:20:00.000Z',
            resolvedAt: null,
            createdAt: '2026-06-30T08:10:00.000Z',
            updatedAt: '2026-06-30T08:20:00.000Z',
          },
        ],
      }),
    });
    const hooks = harness.context.__agentboardTestHooks;
    hooks.state.token = 'token-1';
    hooks.state.projects = [{ id: 'project-1', slug: 'api-project', name: 'API Project' }];
    hooks.state.projectKey = 'api-project';

    await hooks.loadDashboard(false);

    expect(harness.elements.get('dashboard-generated')?.textContent).toContain('generated ');
    expect(harness.elements.get('dashboard-summary')?.innerHTML).toContain('Runs');
    expect(harness.elements.get('dashboard-summary')?.innerHTML).toContain('12');
    expect(harness.elements.get('dashboard-summary')?.innerHTML).toContain('Run → PR');
    expect(harness.elements.get('dashboard-summary')?.innerHTML).toContain('67%');
    expect(harness.elements.get('dashboard-summary')?.innerHTML).toContain('Verify pass');
    expect(harness.elements.get('dashboard-summary')?.innerHTML).toContain('83%');
    expect(harness.elements.get('dashboard-summary')?.innerHTML).toContain('Reopens');
    expect(harness.elements.get('dashboard-summary')?.innerHTML).toContain('1');
    expect(harness.elements.get('dashboard-summary')?.innerHTML).toContain('WOH open');
    expect(harness.elements.get('dashboard-summary')?.innerHTML).toContain('2');
    expect(harness.elements.get('dashboard-summary')?.innerHTML).toContain('WOH p95');
    expect(harness.elements.get('dashboard-summary')?.innerHTML).toContain('2h');

    expect(harness.elements.get('dashboard-task-states')?.innerHTML).toContain('ready-to-develop');
    expect(harness.elements.get('dashboard-task-states')?.innerHTML).toContain('review');
    expect(harness.elements.get('dashboard-clarifications')?.innerHTML).toContain('42');
    expect(harness.elements.get('dashboard-clarifications')?.innerHTML).toContain('product');
    expect(harness.elements.get('dashboard-clarifications')?.innerHTML).toContain('warned');
    expect(harness.elements.get('dashboard-clarifications')?.innerHTML).toContain('Which provider should own the sync?');
    expect(harness.elements.get('dashboard-runs')?.innerHTML).toContain('run-1234');
    expect(harness.elements.get('dashboard-runs')?.innerHTML).toContain('implement');
    expect(harness.elements.get('dashboard-runs')?.innerHTML).toContain('failed');
    expect(harness.elements.get('dashboard-runs')?.innerHTML).toContain('codex-cli');
    expect(harness.elements.get('dashboard-runs')?.innerHTML).toContain('verify failed');
    expect(harness.elements.get('dashboard-verify')?.innerHTML).toContain('run-1234');
    expect(harness.elements.get('dashboard-verify')?.innerHTML).toContain('runner-a');
    expect(harness.elements.get('dashboard-verify')?.innerHTML).toContain('&quot;command&quot;:&quot;pnpm test&quot;');
    expect(harness.elements.get('dashboard-outbox')?.innerHTML).toContain('pr_open');
    expect(harness.elements.get('dashboard-outbox')?.innerHTML).toContain('github_prs');
    expect(harness.elements.get('dashboard-outbox')?.innerHTML).toContain('422 already exists');
    expect(harness.elements.get('dashboard-sync')?.innerHTML).toContain('documentation');
    expect(harness.elements.get('dashboard-sync')?.innerHTML).toContain('warning');
    expect(harness.elements.get('dashboard-sync')?.innerHTML).toContain('Outdated upstream revision');
  });

  it('renders task scope from acceptance.json criteria', () => {
    const harness = loadPublicAppHarness();
    const hooks = harness.context.__agentboardTestHooks;

    const scope = hooks.acceptanceScopeFromSpec({
      schemaVersion: 2,
      criteria: [
        { id: 'api', description: 'API passes.', repo: 'default', scope: 'api', check: { type: 'command', command: 'pnpm test' } },
        { id: 'ui', description: 'UI passes.', repo: 'default', scope: 'ui', check: { type: 'manual' } },
        { id: 'docs', description: 'Docs are updated.', repo: 'docs', scope: 'docs', check: { type: 'manual' } },
      ],
    });

    expect(scope).toEqual({ repos: ['default', 'docs'], scopes: ['api', 'ui', 'docs'] });
    const html = hooks.renderTaskAcceptanceScope(scope);
    expect(html).toContain('repos: default, docs');
    expect(html).toContain('api, ui');
    expect(html).not.toContain('technical-scope');
  });

  it('loads the Tasks tab through project-scoped contract endpoints and renders the task board', async () => {
    const project = ProjectSummarySchema.parse({
      id: 'project-1',
      slug: 'api-project',
      name: 'API Project',
      config: {
        initialState: 'backlog',
        doneState: 'done',
        states: {
          backlog: { transitions: ['in-progress'] },
          'in-progress': { transitions: ['review'] },
          review: { transitions: ['done'] },
          done: {},
        },
      },
    });
    const tasks = [
      ProjectTaskDetailSchema.parse({
        id: 'task-1',
        projectId: project.id,
        key: '42',
        title: 'Implement the served UI task board',
        description: 'Tighten /ui contract coverage.',
        state: 'in-progress',
        metadata: {},
        externalProvider: 'jira',
        externalId: 'AB-42',
        externalDeletedAt: null,
        claimedBy: 'worker-a',
        leaseExpiresAt: '2026-07-01T10:05:30.000Z',
        createdAt: '2026-07-01T09:00:00.000Z',
        updatedAt: '2026-07-01T09:30:00.000Z',
      }),
      ProjectTaskDetailSchema.parse({
        id: 'task-2',
        projectId: project.id,
        key: '43',
        title: 'Review the contract fixture',
        description: 'Verify task board ordering.',
        state: 'review',
        metadata: {},
        externalProvider: null,
        externalId: null,
        externalDeletedAt: null,
        claimedBy: null,
        leaseExpiresAt: null,
        createdAt: '2026-07-01T09:10:00.000Z',
        updatedAt: '2026-07-01T09:40:00.000Z',
      }),
    ];
    const integrations = [
      ProjectIntegrationSchema.parse({
        id: 'integration-1',
        projectId: project.id,
        provider: 'jira',
        name: 'Jira',
        config: {
          statusOrder: ['Backlog', 'In Progress', 'Review', 'Done'],
          statusMap: {
            Backlog: 'backlog',
            'In Progress': 'in-progress',
            Review: 'review',
            Done: 'done',
          },
        },
        credentialsRef: null,
        hasCredentials: true,
        enabled: true,
      }),
    ];
    const clarifications = new Map([
      [
        '42',
        ClarificationThreadProjectionSchema.parse({
          taskKey: '42',
          openThread: {
            threadId: 'thread-1',
            status: 'open',
            workflow: 'clarify',
            agentProfileKey: 'pm',
            audience: 'human',
            question: 'Who approves the rollout window?',
            askedBy: 'agent',
            answeredBy: null,
            openedByRunId: 'run-1',
            closedByRunId: null,
            askedCommentId: 'comment-1',
            answeredCommentId: null,
            openedAt: '2026-07-01T09:45:00.000Z',
            answeredAt: null,
          },
          threads: [],
        }),
      ],
      [
        '43',
        ClarificationThreadProjectionSchema.parse({
          taskKey: '43',
          openThread: null,
          threads: [],
        }),
      ],
    ]);
    const contexts = new Map([
      [
        '42',
        ContextResponseSchema.parse({
          docs: [
            {
              name: 'acceptance.json',
              version: 1,
              content: JSON.stringify({
                schemaVersion: 2,
                criteria: [
                  { id: 'api', description: 'API tests pass.', repo: 'default', scope: 'api', check: { type: 'command', command: 'pnpm test' } },
                  { id: 'ui', description: 'UI renders task board.', repo: 'default', scope: 'ui', check: { type: 'manual' } },
                ],
              }),
              createdBy: 'agent',
              createdAt: '2026-07-01T09:50:00.000Z',
            },
          ],
        }),
      ],
      [
        '43',
        ContextResponseSchema.parse({
          docs: [],
        }),
      ],
    ]);
    const fetch = vi.fn(async (url: string) => {
      if (url === '/v1/projects/project-1') return jsonOk(project);
      if (url === '/v1/projects/project-1/tasks') return jsonOk(tasks);
      if (url === '/v1/projects/project-1/integrations') return jsonOk(integrations);
      if (url === '/v1/projects/project-1/tasks/42/clarification') return jsonOk(clarifications.get('42'));
      if (url === '/v1/projects/project-1/tasks/43/clarification') return jsonOk(clarifications.get('43'));
      if (url === '/v1/projects/project-1/tasks/42/context') return jsonOk(contexts.get('42'));
      if (url === '/v1/projects/project-1/tasks/43/context') return jsonOk(contexts.get('43'));
      throw new Error('Unexpected fetch: ' + url);
    });
    const harness = loadPublicAppHarness({
      fetch,
      now: Date.parse('2026-07-01T10:00:00.000Z'),
    });
    const hooks = harness.context.__agentboardTestHooks;
    hooks.state.token = 'token-1';
    hooks.state.projects = [{ id: project.id, slug: project.slug, name: project.name }];
    hooks.state.projectKey = project.slug;

    await hooks.loadTasks();

    expect(fetch).toHaveBeenCalledWith(
      '/v1/projects/project-1',
      { headers: { Authorization: 'Bearer token-1' } },
    );
    expect(fetch).toHaveBeenCalledWith(
      '/v1/projects/project-1/tasks',
      { headers: { Authorization: 'Bearer token-1' } },
    );
    expect(fetch).toHaveBeenCalledWith(
      '/v1/projects/project-1/integrations',
      { headers: { Authorization: 'Bearer token-1' } },
    );
    expect(fetch).toHaveBeenCalledWith(
      '/v1/projects/project-1/tasks/42/clarification',
      { headers: { Authorization: 'Bearer token-1' } },
    );
    expect(fetch).toHaveBeenCalledWith(
      '/v1/projects/project-1/tasks/42/context',
      { headers: { Authorization: 'Bearer token-1' } },
    );
    expect(fetch).toHaveBeenCalledWith(
      '/v1/projects/project-1/tasks/43/clarification',
      { headers: { Authorization: 'Bearer token-1' } },
    );
    expect(fetch).toHaveBeenCalledWith(
      '/v1/projects/project-1/tasks/43/context',
      { headers: { Authorization: 'Bearer token-1' } },
    );

    const workflowColumns = getElement(harness.elements, 'workflow-columns');
    expect(workflowColumns.children).toHaveLength(4);
    const orderedColumns = workflowColumns.children.map((column) => column.innerHTML);
    expect(orderedColumns[0]).toContain('backlog');
    expect(orderedColumns[1]).toContain('in-progress');
    expect(orderedColumns[2]).toContain('review');
    expect(orderedColumns[3]).toContain('done');

    const inProgressCards = workflowColumns.children[1]?.querySelector('.workflow-col-tasks');
    expect(inProgressCards?.innerHTML).toContain('42');
    expect(inProgressCards?.innerHTML).toContain('Implement the served UI task board');
    expect(inProgressCards?.innerHTML).toContain('claimed: worker-a');
    expect(inProgressCards?.innerHTML).toContain('Who approves the rollout window?');
    expect(inProgressCards?.innerHTML).toContain('repos: default');
    expect(inProgressCards?.innerHTML).toContain('api, ui');
    expect(inProgressCards?.children[0]?.children[0]?.textContent).toBe('lease: 5m30s');

    const reviewCards = workflowColumns.children[2]?.querySelector('.workflow-col-tasks');
    expect(reviewCards?.innerHTML).toContain('43');
    expect(reviewCards?.innerHTML).toContain('Review the contract fixture');
  });

  it('does not expose Confluence page hierarchy catalog controls', () => {
    const appJs = readFileSync(resolve('packages/server/public/app.js'), 'utf8');
    const html = readFileSync(resolve('packages/server/public/index.html'), 'utf8');

    expect(appJs).not.toContain('confluence-pages');
    expect(html).not.toContain('confluence-pages');
    expect(html).not.toContain('parent pages');
    expect(html).toContain('publish parent page');
  });

  it('loads memory docs, decisions, run evidence, sync issues, and outbox issues', async () => {
    const fetch = vi.fn(async (url: string) => {
      if (url.includes('/documentation?')) {
        return jsonOk([memoryDoc()]);
      }
      if (url.includes('/design-decisions?')) {
        return jsonOk([memoryDecision()]);
      }
      if (url.includes('/run-evidence?')) {
        return jsonOk([memoryRunEvidence()]);
      }
      if (url.includes('/memory/sync-issues')) {
        return jsonOk([memorySyncIssue()]);
      }
      if (url.includes('/outbox-issues')) {
        return jsonOk([
          memoryOutboxIssue(),
          memoryOutboxIssue({
            id: 'job-2',
            kind: 'documentation_publish',
            provider: 'confluence',
            integrationId: 'integration-1',
            taskId: null,
            lastError: 'publish boom',
          }),
        ]);
      }
      return jsonOk([]);
    });
    const harness = loadPublicAppHarness({ fetch });
    const hooks = harness.context.__agentboardTestHooks;
    hooks.state.token = 'token-1';
    hooks.state.projects = [{ id: 'project-1', slug: 'api-project', name: 'API Project' }];
    hooks.state.projectKey = 'api-project';
    getElement(harness.elements, 'memory-doc-search').value = 'billing';

    await hooks.loadMemory();

    expect(fetch).toHaveBeenCalledWith(
      '/v1/projects/project-1/documentation?limit=20&query=billing',
      { headers: { Authorization: 'Bearer token-1' } },
    );
    expect(fetch).toHaveBeenCalledWith(
      '/v1/projects/project-1/run-evidence?limit=20',
      { headers: { Authorization: 'Bearer token-1' } },
    );
    expect(fetch).toHaveBeenCalledWith(
      '/v1/projects/project-1/design-decisions?limit=50',
      { headers: { Authorization: 'Bearer token-1' } },
    );
    expect(fetch).toHaveBeenCalledWith(
      '/v1/projects/project-1/memory/sync-issues',
      { headers: { Authorization: 'Bearer token-1' } },
    );
    expect(fetch).toHaveBeenCalledWith(
      '/v1/projects/project-1/outbox-issues',
      { headers: { Authorization: 'Bearer token-1' } },
    );
    expect(harness.elements.get('memory-docs-tbody')?.innerHTML).toContain('Billing ADR');
    expect(harness.elements.get('memory-decisions-tbody')?.innerHTML).toContain('adr-1');
    expect(harness.elements.get('memory-evidence-tbody')?.innerHTML).toContain('run-1234');
    expect(harness.elements.get('memory-issues-tbody')?.innerHTML).toContain('stale');
    expect(harness.elements.get('memory-issues-tbody')?.innerHTML).toContain('documentation');
    expect(harness.elements.get('memory-outbox-tbody')?.innerHTML).toContain('data-job="job-1"');
    expect(harness.elements.get('memory-outbox-tbody')?.innerHTML).toContain('documentation_publish');
    expect(harness.elements.get('memory-outbox-tbody')?.innerHTML).toContain('data-kind="documentation_publish"');
  });

  it('loads memory detail panes from canonical detail contracts', async () => {
    const docDetail = DocumentationDocumentSchema.parse({
      id: 'doc-1',
      projectId: 'project-1',
      integrationId: 'integration-1',
      externalId: 'DOC-1',
      spaceKey: 'ENG',
      title: 'Billing ADR',
      url: 'https://wiki.example/doc-1',
      labels: ['billing', 'architecture'],
      versionNumber: 12,
      sourceUpdatedAt: '2026-07-01T08:00:00.000Z',
      bodyStorage: '<p>Billing storage</p>',
      bodyMarkdown: '# Billing\n\nUse internal ledger.',
      metadata: { author: 'alice' },
      deletedAt: null,
      publishKey: null,
      createdAt: '2026-07-01T08:10:00.000Z',
      updatedAt: '2026-07-01T08:20:00.000Z',
    });
    const decisionDetail = memoryDecision({
      key: 'adr-42',
      title: 'Use internal ledger',
      sourceVersionNumber: 12,
      sourceUpdatedAt: '2026-07-01T08:00:00.000Z',
      lastSyncedAt: '2026-07-01T08:30:00.000Z',
    });
    const evidenceDetail = RunEvidenceSnapshotSchema.parse({
      id: 'snapshot-1',
      projectId: 'project-1',
      runId: 'run-1234',
      taskId: 'task-1',
      sourceKeys: ['docs:billing', 'decisions:adr-42'],
      evidence: [
        {
          sourceKey: 'docs:billing',
          provider: 'confluence',
          integrationId: 'integration-1',
          kind: 'documentation',
          id: 'doc-1',
          title: 'Billing ADR',
          url: 'https://wiki.example/doc-1',
          content: 'Use internal ledger.',
          score: 0.91,
          metadata: { spaceKey: 'ENG' },
        },
        {
          sourceKey: 'decisions:adr-42',
          provider: 'confluence',
          kind: 'decision',
          title: 'Use internal ledger',
          content: 'Decision content.',
          score: 0.86,
          metadata: { area: 'billing' },
        },
      ],
      documentation: [
        {
          id: 'doc-1',
          title: 'Billing ADR',
          url: 'https://wiki.example/doc-1',
          spaceKey: 'ENG',
          score: 0.91,
          content: 'Use internal ledger.',
        },
      ],
      metadata: { selectedBy: 'context-selector' },
      renderedContext: '# Context',
      renderedContextHash: 'hash-1',
      renderedContextBytes: 512,
      renderedContextTokensEstimate: 128,
      renderedContextRecordedAt: '2026-07-01T08:40:00.000Z',
      deliveredContextFiles: [
        {
          path: 'docs/billing.md',
          content: '# Billing',
          hash: 'file-hash',
          bytes: 9,
          tokensEstimate: 3,
        },
      ],
      createdAt: '2026-07-01T08:35:00.000Z',
    });
    const fetch = vi.fn(async (url: string) => {
      if (url === '/v1/projects/project-1/documentation/doc-1') return jsonOk(docDetail);
      if (url === '/v1/projects/project-1/design-decisions/adr-42') return jsonOk(decisionDetail);
      if (url === '/v1/projects/project-1/run-evidence/run-1234') return jsonOk(evidenceDetail);
      throw new Error('Unexpected fetch: ' + url);
    });
    const harness = loadPublicAppHarness({ fetch });
    const hooks = harness.context.__agentboardTestHooks;
    hooks.state.token = 'token-1';
    hooks.state.projects = [{ id: 'project-1', slug: 'api-project', name: 'API Project' }];
    hooks.state.projectKey = 'api-project';

    await hooks.loadMemoryDocDetail('doc-1');
    await hooks.loadMemoryDecisionDetail('adr-42');
    await hooks.loadMemoryEvidenceDetail('run-1234');

    expect(fetch).toHaveBeenCalledWith('/v1/projects/project-1/documentation/doc-1', {
      headers: { Authorization: 'Bearer token-1' },
    });
    expect(fetch).toHaveBeenCalledWith('/v1/projects/project-1/design-decisions/adr-42', {
      headers: { Authorization: 'Bearer token-1' },
    });
    expect(fetch).toHaveBeenCalledWith('/v1/projects/project-1/run-evidence/run-1234', {
      headers: { Authorization: 'Bearer token-1' },
    });
    expect(harness.elements.get('memory-doc-detail')?.textContent).toContain('"title": "Billing ADR"');
    expect(harness.elements.get('memory-doc-detail')?.textContent).toContain('"bodyMarkdown": "# Billing\\n\\nUse internal ledger."');
    expect(harness.elements.get('memory-decision-detail')?.textContent).toContain('"key": "adr-42"');
    expect(harness.elements.get('memory-decision-detail')?.textContent).toContain('"decision": "Use the billing service."');
    expect(harness.elements.get('memory-evidence-detail')?.textContent).toContain('"runId": "run-1234"');
    expect(harness.elements.get('memory-evidence-detail')?.textContent).toContain('"docs:billing"');
    expect(harness.elements.get('memory-evidence-detail')?.textContent).toContain('"title": "Billing ADR"');
    expect(harness.elements.get('memory-evidence-detail')?.textContent).toContain('"content": "Decision content."');
  });

  it('retries outbox issues through the project-scoped retry endpoint and reloads memory', async () => {
    const fetch = vi.fn(async (url: string, init?: { method?: string }) => {
      if (init?.method === 'POST') return jsonOk({ ok: true });
      if (url.includes('/documentation?')) return jsonOk([]);
      if (url.includes('/design-decisions?')) return jsonOk([]);
      if (url.includes('/run-evidence?')) return jsonOk([]);
      if (url.includes('/memory/sync-issues')) return jsonOk([]);
      if (url.includes('/outbox-issues')) return jsonOk([]);
      return jsonOk([]);
    });
    const harness = loadPublicAppHarness({ fetch });
    const hooks = harness.context.__agentboardTestHooks;
    hooks.state.token = 'token-1';
    hooks.state.projects = [{ id: 'project-1', slug: 'api-project', name: 'API Project' }];
    hooks.state.projectKey = 'api-project';
    const button = { disabled: false, textContent: 'Retry' };

    await hooks.retryOutboxIssue('job-1', 'comment_mirror', button);

    expect(fetch).toHaveBeenCalledWith(
      '/v1/projects/project-1/outbox-issues/job-1/retry',
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-1',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ kind: 'comment_mirror' }),
      },
    );
    expect(fetch).toHaveBeenCalledWith(
      '/v1/projects/project-1/documentation?limit=20',
      { headers: { Authorization: 'Bearer token-1' } },
    );
    expect(button.disabled).toBe(true);
  });

  it('loads and creates manual integrations in the served /ui tab with contract-backed payloads', async () => {
    const providers = [
      AdapterProviderSummarySchema.parse({
        provider: 'jira',
        displayName: 'Jira',
        kind: 'issue_tracker',
        supportsProjectIntegration: true,
        capabilities: ['discover'],
      }),
    ];
    const existingIntegration = ProjectIntegrationSchema.parse({
      id: 'integration-1',
      projectId: 'project-1',
      provider: 'jira',
      name: 'Primary Jira',
      config: {
        projectKey: 'OPS',
        statusMap: {
          Backlog: 'backlog',
          Done: 'done',
        },
      },
      credentialsRef: 'secret://jira',
      hasCredentials: true,
      enabled: true,
    });
    const discovery = ProjectIntegrationDiscoveryResultSchema.parse({
      provider: 'jira',
      config: {
        projectKey: 'OPS',
        statusMap: {
          Backlog: 'backlog',
          'In Progress': 'in-progress',
          Done: 'done',
        },
      },
      warnings: [],
    });
    const createdIntegration = ProjectIntegrationSchema.parse({
      id: 'integration-2',
      projectId: 'project-1',
      provider: 'jira',
      name: 'Jira import',
      config: discovery.config,
      credentialsRef: 'secret://jira-2',
      hasCredentials: true,
      enabled: true,
    });
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(jsonOk(providers))
      .mockResolvedValueOnce(jsonOk([existingIntegration]))
      .mockResolvedValueOnce(jsonOk(discovery))
      .mockResolvedValueOnce(jsonOk(createdIntegration))
      .mockResolvedValueOnce(jsonOk([createdIntegration]));
    const harness = loadPublicAppHarness({ fetch });
    const hooks = harness.context.__agentboardTestHooks;
    hooks.state.token = 'token-1';
    hooks.state.projects = [{ id: 'project-1', slug: 'project-1', name: 'Project 1' }];
    hooks.state.projectKey = 'project-1';

    getElement(harness.elements, 'integration-provider').value = 'jira';
    getElement(harness.elements, 'integration-name').value = 'Jira import';
    getElement(harness.elements, 'integration-jira-project').value = 'OPS';
    getElement(harness.elements, 'integration-jira-base-url').value = 'https://example.atlassian.net';
    getElement(harness.elements, 'integration-jira-email').value = 'ops@example.com';
    getElement(harness.elements, 'integration-jira-api-token').value = 'jira-token';
    getElement(harness.elements, 'integration-jira-webhook-secret').value = 'webhook-secret';
    getElement(harness.elements, 'integration-jira-status-map').value = JSON.stringify({
      Backlog: 'backlog',
      Done: 'done',
    });

    await hooks.loadIntegrations();

    expect(fetch).toHaveBeenNthCalledWith(1, '/v1/adapter-providers', {
      headers: { Authorization: 'Bearer token-1' },
    });
    expect(fetch).toHaveBeenNthCalledWith(2, '/v1/projects/project-1/integrations', {
      headers: { Authorization: 'Bearer token-1' },
    });
    expect(harness.elements.get('integrations-list')?.innerHTML).toContain('jira');
    expect(harness.elements.get('integrations-list')?.innerHTML).toContain('Primary Jira');
    expect(harness.elements.get('integrations-list')?.innerHTML).toContain('credentials stored');
    expect(harness.elements.get('integrations-list')?.innerHTML).toContain('Jira OPS');

    await hooks.addIntegrationFromForm();

    expect(fetch).toHaveBeenNthCalledWith(
      3,
      '/v1/projects/project-1/integrations/discover',
      expect.objectContaining({
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-1',
          'Content-Type': 'application/json',
        },
      }),
    );
    expect(fetch).toHaveBeenNthCalledWith(
      4,
      '/v1/projects/project-1/integrations',
      expect.objectContaining({
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-1',
          'Content-Type': 'application/json',
        },
      }),
    );
    expect(fetch).toHaveBeenNthCalledWith(5, '/v1/projects/project-1/integrations', {
      headers: { Authorization: 'Bearer token-1' },
    });

    const discoverCall = fetch.mock.calls[2];
    const createCall = fetch.mock.calls[3];
    const discoverBody = JSON.parse(String(discoverCall?.[1]?.body));
    const createBody = JSON.parse(String(createCall?.[1]?.body));

    expect(discoverBody).toEqual({
      provider: 'jira',
      config: {
        projectKey: 'OPS',
        statusMap: {
          Backlog: 'backlog',
          Done: 'done',
        },
      },
      credentials: {
        baseUrl: 'https://example.atlassian.net',
        email: 'ops@example.com',
        apiToken: 'jira-token',
        webhookSecret: 'webhook-secret',
      },
    });

    const parsedCreateBody = ProjectIntegrationCreateInputSchema.parse(createBody);
    expect(parsedCreateBody).not.toHaveProperty('discover');
    expect(parsedCreateBody).toEqual({
      provider: 'jira',
      name: 'Jira import',
      config: discovery.config,
      credentials: {
        baseUrl: 'https://example.atlassian.net',
        email: 'ops@example.com',
        apiToken: 'jira-token',
        webhookSecret: 'webhook-secret',
      },
    });

    expect(harness.elements.get('integrations-list')?.innerHTML).toContain('Jira import');
    expect(harness.elements.get('integrations-list')?.innerHTML).toContain('Jira OPS');
  });

  it('loads Jira catalog selections in the served /ui tab and writes the discovered status map', async () => {
    const catalog = ProjectIntegrationCatalogResultSchema.parse({
      provider: 'jira',
      resource: 'projects',
      options: [
        { value: 'OPS', label: 'Operations' },
        { value: 'ENG', label: 'Engineering' },
      ],
    });
    const discovery = ProjectIntegrationDiscoveryResultSchema.parse({
      provider: 'jira',
      config: {
        projectKey: 'OPS',
        availableStatuses: ['Backlog', 'Done'],
        statusMap: {
          Backlog: 'backlog',
          Done: 'done',
        },
      },
      warnings: [],
    });
    const projectDetail = ProjectSummarySchema.parse({
      id: 'project-1',
      slug: 'project-1',
      name: 'Project 1',
      createdAt: '2026-07-01T09:00:00.000Z',
      config: {
        initialState: 'backlog',
        doneState: 'done',
        states: {
          backlog: { transitions: ['done'] },
          done: { transitions: [] },
        },
      },
    });
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(jsonOk(catalog))
      .mockResolvedValueOnce(jsonOk(discovery))
      .mockResolvedValueOnce(jsonOk(projectDetail));
    const harness = loadPublicAppHarness({ fetch });
    const hooks = harness.context.__agentboardTestHooks;
    hooks.state.token = 'token-1';
    hooks.state.projects = [{ id: 'project-1', slug: 'project-1', name: 'Project 1' }];
    hooks.state.projectKey = 'project-1';

    getElement(harness.elements, 'integration-jira-base-url').value = 'https://example.atlassian.net';
    getElement(harness.elements, 'integration-jira-email').value = 'ops@example.com';
    getElement(harness.elements, 'integration-jira-api-token').value = 'jira-token';

    await hooks.handleCatalogLoad('jira-projects', 'integration');

    const select = getElement(harness.elements, 'integration-jira-catalog').querySelector('.catalog-project-select') as ElementStub;
    expect(select).toBeTruthy();
    select.value = 'OPS';
    await select.dispatchEvent('change');
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));

    expect(fetch).toHaveBeenNthCalledWith(
      1,
      '/v1/projects/project-1/integrations/catalog',
      expect.objectContaining({
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-1',
          'Content-Type': 'application/json',
        },
      }),
    );
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      '/v1/projects/project-1/integrations/discover',
      expect.objectContaining({
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-1',
          'Content-Type': 'application/json',
        },
      }),
    );
    expect(fetch).toHaveBeenNthCalledWith(3, '/v1/projects/project-1', {
      headers: { Authorization: 'Bearer token-1' },
    });

    const catalogBody = JSON.parse(String(fetch.mock.calls[0]?.[1]?.body));
    expect(ProjectIntegrationCatalogResultSchema.parse(catalog)).toEqual(catalog);
    expect(catalogBody).toEqual({
      provider: 'jira',
      resource: 'projects',
      params: {},
      credentials: {
        baseUrl: 'https://example.atlassian.net',
        email: 'ops@example.com',
        apiToken: 'jira-token',
      },
    });

    const discoverBody = JSON.parse(String(fetch.mock.calls[1]?.[1]?.body));
    expect(discoverBody).toEqual({
      provider: 'jira',
      config: { projectKey: 'OPS', statusMap: {} },
      credentials: {
        baseUrl: 'https://example.atlassian.net',
        email: 'ops@example.com',
        apiToken: 'jira-token',
      },
    });
    expect(getElement(harness.elements, 'integration-jira-project').value).toBe('OPS');
    expect(JSON.parse(getElement(harness.elements, 'integration-jira-status-map').value)).toEqual({
      Backlog: 'backlog',
      Done: 'done',
    });
  });

  it('loads Confluence catalog selections in the served /ui tab and writes the space input', async () => {
    const catalog = ProjectIntegrationCatalogResultSchema.parse({
      provider: 'confluence',
      resource: 'spaces',
      options: [
        { value: 'ENG', label: 'Engineering' },
        { value: 'OPS', label: 'Operations' },
      ],
    });
    const fetch = vi.fn().mockResolvedValueOnce(jsonOk(catalog));
    const harness = loadPublicAppHarness({ fetch });
    const hooks = harness.context.__agentboardTestHooks;
    hooks.state.token = 'token-1';
    hooks.state.projects = [{ id: 'project-1', slug: 'project-1', name: 'Project 1' }];
    hooks.state.projectKey = 'project-1';

    getElement(harness.elements, 'integration-confluence-base-url').value = 'https://example.atlassian.net/wiki';
    getElement(harness.elements, 'integration-confluence-email').value = 'docs@example.com';
    getElement(harness.elements, 'integration-confluence-api-token').value = 'confluence-token';

    await hooks.handleCatalogLoad('confluence-spaces', 'integration');

    const checks = getElement(harness.elements, 'integration-confluence-catalog')
      .querySelectorAll('.confluence-space-check') as ElementStub[];
    expect(checks).toHaveLength(2);
    checks[0]!.checked = true;
    checks[1]!.checked = true;
    await checks[1]!.dispatchEvent('change');

    expect(fetch).toHaveBeenCalledWith(
      '/v1/projects/project-1/integrations/catalog',
      expect.objectContaining({
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-1',
          'Content-Type': 'application/json',
        },
      }),
    );
    const catalogBody = JSON.parse(String(fetch.mock.calls[0]?.[1]?.body));
    expect(catalogBody).toEqual({
      provider: 'confluence',
      resource: 'spaces',
      params: {},
      credentials: {
        baseUrl: 'https://example.atlassian.net/wiki',
        email: 'docs@example.com',
        apiToken: 'confluence-token',
      },
    });
    expect(getElement(harness.elements, 'integration-confluence-spaces').value).toBe('ENG,OPS');
  });

  it('saves advanced integration edits from the served /ui tab with the canonical PATCH body', async () => {
    const updatedIntegration = ProjectIntegrationSchema.parse({
      id: 'integration-1',
      projectId: 'project-1',
      provider: 'jira',
      name: 'Jira import',
      config: {
        projectKey: 'OPS',
        statusMap: { Done: 'done' },
      },
      credentialsRef: 'secret://jira',
      hasCredentials: true,
      enabled: false,
    });
    const providers = [
      AdapterProviderSummarySchema.parse({
        provider: 'jira',
        displayName: 'Jira',
        kind: 'issue_tracker',
        supportsProjectIntegration: true,
        capabilities: ['discover'],
      }),
    ];
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(jsonOk(updatedIntegration))
      .mockResolvedValueOnce(jsonOk(providers))
      .mockResolvedValueOnce(jsonOk([updatedIntegration]));
    const harness = loadPublicAppHarness({ fetch });
    const hooks = harness.context.__agentboardTestHooks;
    hooks.state.token = 'token-1';
    hooks.state.projects = [{ id: 'project-1', slug: 'project-1', name: 'Project 1' }];
    hooks.state.projectKey = 'project-1';
    const row = createElementStub('div');
    row.dataset.integrationId = 'integration-1';
    row.setQuery('.integration-edit-name', elementWithValue('Jira import'));
    row.setQuery('.integration-edit-enabled', elementWithValue('false'));
    row.setQuery('.integration-edit-config', elementWithValue(JSON.stringify({
      projectKey: 'OPS',
      statusMap: { Done: 'done' },
    })));
    row.setQuery('.integration-edit-credentials', elementWithValue(JSON.stringify({
      baseUrl: 'https://example.atlassian.net',
      email: 'ops@example.com',
      apiToken: 'jira-token',
    })));

    await hooks.saveIntegration(row);

    expect(fetch).toHaveBeenNthCalledWith(
      1,
      '/v1/projects/project-1/integrations/integration-1',
      expect.objectContaining({
        method: 'PATCH',
        headers: {
          Authorization: 'Bearer token-1',
          'Content-Type': 'application/json',
        },
      }),
    );
    expect(fetch).toHaveBeenNthCalledWith(2, '/v1/adapter-providers', {
      headers: { Authorization: 'Bearer token-1' },
    });
    expect(fetch).toHaveBeenNthCalledWith(3, '/v1/projects/project-1/integrations', {
      headers: { Authorization: 'Bearer token-1' },
    });
    const patchBody = ProjectIntegrationUpdateInputSchema.parse(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body)));
    expect(patchBody).toEqual({
      name: 'Jira import',
      enabled: false,
      config: {
        projectKey: 'OPS',
        statusMap: { Done: 'done' },
      },
      credentials: {
        baseUrl: 'https://example.atlassian.net',
        email: 'ops@example.com',
        apiToken: 'jira-token',
      },
    });
  });

  it('loads setup fixtures with auth and completes the project-only onboarding path', async () => {
    const template = ProjectTemplateSchema.parse({
      key: 'software-team',
      name: 'Software team',
      description: 'Default software delivery workflow.',
      defaultConfig: {
        initialState: 'backlog',
        doneState: 'done',
        states: {
          backlog: { transitions: ['in-progress'] },
          'in-progress': { transitions: ['review'] },
          review: { transitions: ['done'] },
          done: {},
        },
      },
    });
    const providers = [
      AdapterProviderSummarySchema.parse({
        provider: 'jira',
        displayName: 'Jira',
        kind: 'issue-tracker',
        supportsProjectIntegration: true,
        capabilities: ['discover', 'sync'],
      }),
      AdapterProviderSummarySchema.parse({
        provider: 'github_prs',
        displayName: 'GitHub PRs',
        kind: 'code-hosting',
        supportsProjectIntegration: true,
        capabilities: ['discover'],
      }),
    ];
    const createdProject = ProjectCreateResponseSchema.parse({
      project: {
        id: 'project-9',
        slug: 'setup-only-project',
        name: 'Setup Only Project',
        templateKey: 'software-team',
        config: template.defaultConfig,
      },
      integrations: [],
    });
    const fetch = vi.fn(async (url: string, options?: RequestInit) => {
      if (url === '/v1/project-templates') return jsonOk([template]);
      if (url === '/v1/adapter-providers') return jsonOk(providers);
      if (url === '/v1/projects' && options?.method === 'POST') return jsonOk(createdProject);
      if (url === '/v1/projects') return jsonOk([createdProject.project]);
      throw new Error(`Unexpected fetch: ${url}`);
    });
    const harness = loadPublicAppHarness({ fetch });
    const hooks = harness.context.__agentboardTestHooks;
    hooks.state.token = 'token-setup';
    hooks.state.activeTab = 'setup';

    await hooks.loadSetup();

    expect(fetch).toHaveBeenNthCalledWith(1, '/v1/project-templates', {
      headers: { Authorization: 'Bearer token-setup' },
    });
    expect(fetch).toHaveBeenNthCalledWith(2, '/v1/adapter-providers', {
      headers: { Authorization: 'Bearer token-setup' },
    });
    expect(harness.elements.get('project-template-select')?.innerHTML).toContain('Software team');
    expect(harness.elements.get('onboarding-provider-choices')?.innerHTML).toContain('Jira');
    expect(harness.elements.get('onboarding-provider-choices')?.innerHTML).toContain('GitHub PRs');

    getElement(harness.elements, 'project-name-input').value = 'Setup Only Project';
    getElement(harness.elements, 'project-template-select').value = 'software-team';

    await hooks.onboardingNext();
    await hooks.onboardingNext();
    await hooks.onboardingNext();

    expect(fetch).toHaveBeenNthCalledWith(
      3,
      '/v1/projects',
      expect.objectContaining({
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-setup',
          'Content-Type': 'application/json',
        },
      }),
    );

    const createProjectCall = fetch.mock.calls[2];
    const parsedCreateProjectBody = ProjectCreateInputSchema.parse(
      JSON.parse(String(createProjectCall?.[1]?.body)),
    );
    expect(parsedCreateProjectBody).toEqual({
      name: 'Setup Only Project',
      templateKey: 'software-team',
    });
    expect(hooks.state.onboarding.project).toEqual(createdProject.project);
    expect(hooks.state.projectKey).toBe('setup-only-project');
    expect(harness.context.localStorage.setItem).toHaveBeenCalledWith('ab_project', 'setup-only-project');
    expect(harness.elements.get('onboarding-review')?.innerHTML).toContain('Project ready with no integrations.');

    await hooks.onboardingNext();

    expect(fetch).toHaveBeenNthCalledWith(4, '/v1/projects', {
      headers: { Authorization: 'Bearer token-setup' },
    });
    expect(harness.elements.get('onboarding-activation')?.innerHTML).toContain('Project is ready.');
    expect(hooks.state.onboarding.step).toBe(4);
  });
});

type ElementStub = {
  id: string;
  innerHTML: string;
  textContent: string;
  value: string;
  disabled: boolean;
  checked: boolean;
  className: string;
  style: Record<string, unknown>;
  dataset: Record<string, string>;
  classList: {
    add: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
    toggle: ReturnType<typeof vi.fn>;
    contains: ReturnType<typeof vi.fn>;
  };
  appendChild: ReturnType<typeof vi.fn>;
  addEventListener: ReturnType<typeof vi.fn>;
  dispatchEvent: (event: string) => Promise<void>;
  querySelector: ReturnType<typeof vi.fn>;
  querySelectorAll: ReturnType<typeof vi.fn>;
  setQuery: (selector: string, element: ElementStub) => void;
  remove: ReturnType<typeof vi.fn>;
  focus: ReturnType<typeof vi.fn>;
  children: ElementStub[];
};

function loadPublicAppHarness(input: { fetch?: ReturnType<typeof vi.fn>; dashboard?: DashboardFixture; now?: number } = {}) {
  const elements = new Map<string, ElementStub>();
  let intervalId = 0;
  let timeoutId = 0;
  const eventSources: Array<{
    url: string;
    onopen?: () => void;
    onmessage: (event: { data?: string; lastEventId?: string }) => void | Promise<void>;
    onerror?: () => void;
    close: ReturnType<typeof vi.fn>;
  }> = [];
  const dashboard = input.dashboard ?? dashboardFixture();
  const fetch = input.fetch ?? vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => dashboard,
  }));
  const context = {
    console,
    fetch,
    setTimeout: vi.fn((_fn: () => void) => {
      timeoutId += 1;
      return timeoutId;
    }),
    clearTimeout: vi.fn(),
    setInterval: vi.fn((_fn: () => void) => {
      intervalId += 1;
      return intervalId;
    }),
    clearInterval: vi.fn(),
    Date: makeVmDate(input.now),
    localStorage: {
      getItem: vi.fn(() => ''),
      setItem: vi.fn(),
      removeItem: vi.fn(),
    },
    document: {
      getElementById: (id: string) => getElement(elements, id),
      createElement: (tag: string) => createElementStub(tag),
      querySelectorAll: vi.fn(() => []),
      addEventListener: vi.fn(),
    },
    EventSource: class MockEventSource {
      url: string;
      onmessage: (event: { data?: string; lastEventId?: string }) => void | Promise<void> = () => undefined;
      close = vi.fn();

      constructor(url: string) {
        this.url = url;
        eventSources.push(this);
      }
    },
    __agentboardTestHooks: undefined as unknown,
  };
  (context as Record<string, unknown>)['window'] = context;
  vm.runInNewContext(
    readFileSync(resolve(process.cwd(), 'packages/server/public/app.js'), 'utf8'),
    context,
  );
  return { context: context as typeof context & { __agentboardTestHooks: PublicDashboardHooks }, elements, eventSources, fetch };
}

interface PublicDashboardHooks {
  state: {
    token: string;
    projects: Array<{ id: string; slug: string; name: string }>;
    projectKey: string;
    activeTab: string;
    dashboardLastEventId: string | number;
    lastEventId: string | number;
    onboarding: {
      step: number;
      project: { id: string; slug: string; name: string } | null;
    };
  };
  addIntegrationFromForm(): Promise<void>;
  handleCatalogLoad(kind: string, prefix: string): Promise<void>;
  loadDashboard(withStream: boolean): Promise<void>;
  loadEvents(): Promise<void>;
  loadIntegrations(): Promise<void>;
  loadSetup(): Promise<void>;
  loadTasks(): Promise<void>;
  loadRuns(): Promise<void>;
  loadConfig(): Promise<void>;
  loadMemory(): Promise<void>;
  loadMemoryDocDetail(docId: string): Promise<void>;
  loadMemoryDecisionDetail(key: string): Promise<void>;
  loadMemoryEvidenceDetail(runId: string): Promise<void>;
  onboardingNext(): Promise<void>;
  acceptanceScopeFromSpec(spec: unknown): { repos: string[]; scopes: string[] } | null;
  renderTaskAcceptanceScope(scope: { repos?: string[]; scopes?: string[] } | null): string;
  retryOutboxIssue(jobId: string, kind: string, button?: { disabled: boolean; textContent: string }): Promise<void>;
  saveIntegration(row: ElementStub): Promise<void>;
}

function getElement(elements: Map<string, ElementStub>, id: string): ElementStub {
  const existing = elements.get(id);
  if (existing) return existing;
  const el = createElementStub('div', id);
  elements.set(id, el);
  return el;
}

function createElementStub(_tag: string, id = ''): ElementStub {
  const queries = new Map<string, ElementStub>();
  const queryLists = new Map<string, ElementStub[]>();
  const listeners = new Map<string, Array<() => void | Promise<void>>>();
  let innerHTML = '';
  let textContent = '';
  const el = {
    id,
    value: '',
    disabled: false,
    checked: false,
    className: '',
    style: {},
    dataset: {},
    children: [] as ElementStub[],
    classList: {
      add: vi.fn(),
      remove: vi.fn(),
      toggle: vi.fn(),
      contains: vi.fn(() => false),
    },
    appendChild: vi.fn((child: ElementStub) => {
      el.children.push(child);
      innerHTML += serializeElement(child);
      return child;
    }),
    addEventListener: vi.fn((event: string, listener: () => void | Promise<void>) => {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
    }),
    dispatchEvent: async (event: string) => {
      for (const listener of listeners.get(event) ?? []) {
        await listener.call(el);
      }
    },
    querySelector: vi.fn((selector: string) => queries.get(selector) ?? null),
    querySelectorAll: vi.fn((selector: string) => {
      if (selector === '.confluence-space-check:checked') {
        return (queryLists.get('.confluence-space-check') ?? []).filter((check) => check.checked);
      }
      return queryLists.get(selector) ?? [];
    }),
    setQuery: (selector: string, element: ElementStub) => {
      queries.set(selector, element);
    },
    remove: vi.fn(),
    focus: vi.fn(),
  } as ElementStub;

  Object.defineProperty(el, 'innerHTML', {
    get: () => innerHTML,
    set: (value: string) => {
      innerHTML = value;
      textContent = stripHtml(value);
      el.children = [];
      queries.clear();
      if (value.includes('workflow-col-tasks')) {
        queries.set('.workflow-col-tasks', createElementStub('div'));
      }
      if (value.includes('integration-edit-enabled')) {
        queries.set('.integration-edit-enabled', createElementStub('select'));
      }
      if (value.includes('catalog-project-select')) {
        queries.set('.catalog-project-select', createElementStub('select'));
      }
      if (value.includes('jira-status-select')) {
        const selects = parseJiraStatusSelects(value);
        queryLists.set('.jira-status-select', selects);
      }
      if (value.includes('confluence-space-check')) {
        const checks = parseConfluenceSpaceChecks(value);
        queryLists.set('.confluence-space-check', checks);
        queryLists.set('.confluence-space-check:checked', checks.filter((check) => check.checked));
      }
    },
    enumerable: true,
    configurable: true,
  });

  Object.defineProperty(el, 'textContent', {
    get: () => textContent,
    set: (value: string) => {
      textContent = value;
      innerHTML = value;
    },
    enumerable: true,
    configurable: true,
  });

  return el;
}

function elementWithValue(value: string): ElementStub {
  const element = createElementStub('input');
  element.value = value;
  return element;
}

function parseJiraStatusSelects(value: string): ElementStub[] {
  return Array.from(value.matchAll(/class="jira-status-select" data-status="([^"]+)"[\s\S]*?<\/select>/g)).map((match) => {
    const select = createElementStub('select');
    select.dataset.status = unescapeHtml(match[1] ?? '');
    const selected = match[0].match(/<option value="([^"]+)" selected>/);
    select.value = selected ? unescapeHtml(selected[1] ?? '') : '';
    return select;
  });
}

function parseConfluenceSpaceChecks(value: string): ElementStub[] {
  return Array.from(value.matchAll(/class="confluence-space-check" value="([^"]+)"/g)).map((match) => {
    const check = createElementStub('input');
    check.value = unescapeHtml(match[1] ?? '');
    return check;
  });
}

function unescapeHtml(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function serializeElement(el: ElementStub): string {
  return el.innerHTML || el.textContent || '';
}

function stripHtml(value: string): string {
  return value.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function makeVmDate(now?: number): DateConstructor {
  if (now === undefined) return Date;
  const fixedNow = now;
  return class extends Date {
    constructor(value?: string | number | Date) {
      if (value === undefined) {
        super(fixedNow);
      } else {
        super(value);
      }
    }

    static now() {
      return fixedNow;
    }
  } as DateConstructor;
}

function memoryDoc(overrides: Record<string, unknown> = {}) {
  return DocumentationSearchResultSchema.parse({
    id: 'doc-1',
    title: 'Billing ADR',
    url: 'https://docs.test/doc-1',
    spaceKey: 'ENG',
    score: 0.75,
    content: 'Billing architecture decision.',
    ...overrides,
  });
}

function memoryDecision(overrides: Record<string, unknown> = {}) {
  return DesignDecisionSchema.parse({
    id: 'decision-1',
    projectId: 'project-1',
    integrationId: 'integration-1',
    externalId: 'page-1',
    key: 'adr-1',
    title: 'Billing ADR',
    status: 'accepted',
    decisionType: 'architecture',
    areaKeys: ['billing'],
    context: 'Billing needs an ADR.',
    decision: 'Use the billing service.',
    consequences: 'Billing changes stay explicit.',
    constraints: 'No external secrets in memory.',
    supersedesKey: null,
    sourceLinks: ['https://docs.test/adr-1'],
    confluencePublishKey: null,
    sourceUrl: 'https://docs.test/adr-1',
    sourceVersionNumber: 3,
    sourceUpdatedAt: '2026-06-30T09:05:00.000Z',
    lastSyncedAt: '2026-06-30T09:06:00.000Z',
    contentHash: 'hash-1',
    deletedAt: null,
    decidedAt: '2026-06-30T09:00:00.000Z',
    lastVerifiedAt: null,
    createdBy: 'system',
    updatedBy: 'system',
    createdAt: '2026-06-30T09:00:00.000Z',
    updatedAt: '2026-06-30T09:06:00.000Z',
    ...overrides,
  });
}

function memoryRunEvidence(overrides: Record<string, unknown> = {}) {
  return RunEvidenceSummarySchema.parse({
    id: 'snapshot-1',
    projectId: 'project-1',
    runId: 'run-123456789',
    taskId: 'task-1',
    sourceKeys: ['project.docs'],
    evidenceCount: 2,
    documentationCount: 1,
    metadata: { contextSelection: { budgetTokens: 1024 } },
    renderedContextHash: 'abc123',
    renderedContextBytes: 2048,
    renderedContextTokensEstimate: 512,
    renderedContextRecordedAt: '2026-06-30T09:01:00.000Z',
    createdAt: '2026-06-30T09:00:00.000Z',
    ...overrides,
  });
}

function memorySyncIssue(overrides: Record<string, unknown> = {}) {
  return DocumentationSyncIssueSchema.parse({
    id: 'sync-issue-1',
    projectId: 'project-1',
    integrationId: 'integration-1',
    externalId: 'doc-1',
    sourceType: 'documentation',
    severity: 'warning',
    message: 'stale',
    details: {},
    lastSeenAt: '2026-06-30T09:05:00.000Z',
    resolvedAt: null,
    createdAt: '2026-06-30T09:05:00.000Z',
    updatedAt: '2026-06-30T09:05:00.000Z',
    ...overrides,
  });
}

function memoryOutboxIssue(overrides: Record<string, unknown> = {}) {
  return OutboxIssueSchema.parse({
    id: 'job-1',
    kind: 'comment_mirror',
    projectId: 'project-1',
    provider: 'jira',
    integrationId: null,
    taskId: 'task-1',
    attempts: 5,
    lastError: 'boom',
    createdAt: '2026-06-30T09:00:00.000Z',
    updatedAt: '2026-06-30T09:10:00.000Z',
    ...overrides,
  });
}

type DashboardFixture = ReturnType<typeof ProjectDashboardSchema.parse>;

function dashboardFixture(
  overrides: Omit<Partial<DashboardFixture>, 'metrics'> & {
    metrics?: Partial<DashboardFixture['metrics']>;
  } = {},
) {
  const { metrics: metricOverrides, ...dashboardOverrides } = overrides;
  const metrics = {
    windowDays: 30,
    generatedAt: '2026-06-25T12:00:00.000Z',
    runsTotal: 3,
    runsReachedPr: 2,
    runToPrRate: 2 / 3,
    prsTotal: 2,
    prsVerifiedGreen: 1,
    verifyPassRate: 0.5,
    reopens: 0,
    clarifyToPrMedianSeconds: 3600,
    waitingOnHumanAge: {
      openCount: 1,
      p50Seconds: 1800,
      p95Seconds: 3600,
    },
    ...(metricOverrides ?? {}),
  };

  return ProjectDashboardSchema.parse(Object.assign({
    projectId: 'project-1',
    generatedAt: '2026-06-25T12:00:00.000Z',
    metrics,
    taskStateCounts: [{ state: 'review', count: 2 }],
    openClarifications: [],
    recentRuns: [],
    verifyFailures: [],
    outboxIssues: [],
    syncIssues: [],
  }, dashboardOverrides, { metrics }));
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function jsonOk(body: unknown) {
  return {
    ok: true,
    status: 200,
    json: async () => body,
  } as Response;
}
