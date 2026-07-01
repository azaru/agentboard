import { describe, expect, it } from 'vitest';
import {
  OutboxIssueSchema,
  ProjectDashboardQuerySchema,
  ProjectDashboardSchema,
  ProjectOutboxIssueRetryInputSchema,
  ProjectOutboxIssuesQuerySchema,
} from './projectDashboard.js';

describe('ProjectDashboardQuerySchema', () => {
  it('coerces positive windowDays query strings', () => {
    const query = ProjectDashboardQuerySchema.parse({ windowDays: '7' });

    expect(query.windowDays).toBe(7);
  });
});

describe('ProjectOutboxIssuesQuerySchema', () => {
  it('coerces positive limit query strings', () => {
    const query = ProjectOutboxIssuesQuerySchema.parse({ limit: '20' });

    expect(query.limit).toBe(20);
  });
});

describe('ProjectOutboxIssueRetryInputSchema', () => {
  it('parses retry bodies with canonical outbox issue kinds', () => {
    const input = ProjectOutboxIssueRetryInputSchema.parse({ kind: 'semantic_memory' });

    expect(input.kind).toBe('semantic_memory');
  });
});

describe('ProjectDashboardSchema', () => {
  it('parses a representative dashboard payload with JSON timestamp strings', () => {
    const dashboard = ProjectDashboardSchema.parse({
      projectId: 'project-1',
      generatedAt: '2026-06-30T09:00:00.000Z',
      metrics: {
        windowDays: 30,
        generatedAt: '2026-06-30T09:00:00.000Z',
        runsTotal: 12,
        runsReachedPr: 8,
        runToPrRate: 2 / 3,
        prsTotal: 6,
        prsVerifiedGreen: 5,
        verifyPassRate: 5 / 6,
        reopens: 1,
        clarifyToPrMedianSeconds: 7200,
        waitingOnHumanAge: {
          openCount: 2,
          p50Seconds: 1800,
          p95Seconds: 5400,
        },
      },
      taskStateCounts: [
        { state: 'ready-to-develop', count: 3 },
      ],
      openClarifications: [
        {
          projectId: 'project-1',
          taskId: 'task-1',
          taskKey: '1',
          taskTitle: 'Clarify scope',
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
          id: 'run-1',
          taskKey: '1',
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
          runId: 'run-1',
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
    });

    expect(dashboard.metrics.waitingOnHumanAge.p95Seconds).toBe(5400);
    expect(dashboard.outboxIssues[0]?.createdAt).toBe('2026-06-30T08:00:00.000Z');
    expect(dashboard.syncIssues[0]?.sourceType).toBe('documentation');
  });
});

describe('OutboxIssueSchema', () => {
  it('parses the public outbox issue JSON shape', () => {
    const issue = OutboxIssueSchema.parse({
      id: 'job-1',
      kind: 'work_item_transition',
      projectId: 'project-1',
      provider: 'jira',
      integrationId: null,
      taskId: 'task-1',
      attempts: 5,
      lastError: 'transition mapping missing',
      createdAt: '2026-06-30T08:00:00.000Z',
      updatedAt: '2026-06-30T08:15:00.000Z',
    });

    expect(issue.kind).toBe('work_item_transition');
    expect(issue.updatedAt).toBe('2026-06-30T08:15:00.000Z');
  });

  it('rejects Date objects for public timestamps', () => {
    const parsed = OutboxIssueSchema.safeParse({
      id: 'job-1',
      kind: 'pr_open',
      projectId: 'project-1',
      provider: 'github_prs',
      integrationId: 'integration-1',
      taskId: 'task-1',
      attempts: 5,
      lastError: 'boom',
      createdAt: new Date('2026-06-30T08:00:00.000Z'),
      updatedAt: new Date('2026-06-30T08:15:00.000Z'),
    });

    expect(parsed.success).toBe(false);
    if (parsed.success) {
      return;
    }
    expect(parsed.error.issues.map(issue => issue.path)).toEqual([
      ['createdAt'],
      ['updatedAt'],
    ]);
  });
});
