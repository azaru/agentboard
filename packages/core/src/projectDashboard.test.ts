import { describe, expect, it } from 'vitest';
import { getProjectDashboard } from './index.js';

describe('project dashboard aggregate', () => {
  it('returns prepared project dashboard panels', async () => {
    const now = new Date('2026-06-25T12:00:00.000Z');
    const db = {
      query: async (sql: string) => {
        if (sql.includes("type = 'clarification.question_opened'")) {
          return { rows: [{
            project_id: 'project-1',
            task_id: 'task-1',
            task_key: '1',
            task_title: 'Clarify billing',
            task_state: 'clarify-business',
            run_id: 'run-clarify',
            occurred_at: new Date('2026-06-25T10:00:00.000Z'),
            payload: {
              runId: 'run-clarify',
              threadId: 'task-1:clarify',
              workflow: 'clarify',
              audience: 'business',
              requiredRole: 'product',
              question: 'Who signs off?',
            },
            workflow_config: {
              states: {
                'clarify-business': {
                  clarifySla: { warnAfter: '1h', escalateAfter: '4h', notify: { comment: true } },
                },
              },
            },
          }] };
        }
        if (sql.includes('JOIN project_workflow')) {
          return { rows: [{
            id: 'project-1',
            organization_id: 'org-1',
            name: 'Project',
            slug: 'project',
            template_key: null,
            config: { doneState: 'done', states: { review: { transitions: ['done'] } } },
            config_yaml: '',
            created_at: now,
            updated_at: now,
          }] };
        }
        if (sql.includes('FROM project_workflow')) {
          return { rows: [{ config: { doneState: 'done', states: { review: { transitions: ['done'] } } } }] };
        }
        if (sql.includes('type = ANY')) {
          return { rows: [{
            id: 'event-usage',
            occurred_at: now,
            type: 'run.usage_reported',
            task_id: 'task-1',
            run_id: 'run-1',
            payload: {
              agentProfile: 'codex-cli',
              executorKey: 'codex-cli',
              usage: { tokens: { total: 10 }, cost: { amount: 0.1, currency: 'USD' }, latencyMs: 100 },
            },
          }] };
        }
        if (sql.includes('FROM tasks') && sql.includes('GROUP BY state')) {
          return { rows: [{ state: 'ready', count: '2' }] };
        }
        if (sql.includes('FROM runs r')) {
          return { rows: [{
            id: 'run-1',
            task_key: '1',
            workflow: 'implement',
            status: 'failed',
            worker: 'worker-1',
            agent_profile: 'codex-cli',
            error: 'verification failed',
            created_at: now,
            finished_at: now,
          }] };
        }
        if (sql.includes("type = 'workflow.verify_failed'")) {
          return { rows: [{
            id: 'event-verify',
            task_id: 'task-1',
            run_id: 'run-1',
            occurred_at: now,
            actor: 'runner',
            payload: { command: 'pnpm test' },
          }] };
        }
        if (sql.includes(') issues')) {
          return { rows: [] };
        }
        if (sql.includes('FROM documentation_sync_issues')) {
          return { rows: [] };
        }
        throw new Error(`unexpected query: ${sql}`);
      },
    };

    const dashboard = await getProjectDashboard(db as never, {
      projectId: 'project-1',
      now,
    });

    expect(dashboard.taskStateCounts).toEqual([{ state: 'ready', count: 2 }]);
    expect(dashboard.openClarifications[0]).toMatchObject({
      taskKey: '1',
      expectedOwner: 'product',
      ageSeconds: 7200,
      status: 'warning',
    });
    expect(dashboard.recentRuns[0]).toMatchObject({ id: 'run-1', taskKey: '1', agentProfile: 'codex-cli' });
    expect(dashboard.verifyFailures[0]).toMatchObject({ id: 'event-verify', runId: 'run-1' });
    expect(dashboard.metrics.usage).toMatchObject({
      runsReported: 1,
      tokens: { total: 10 },
      cost: { amount: 0.1, currency: 'USD', mixedCurrency: false },
      latencyMs: { average: 100 },
    });
  });
});
