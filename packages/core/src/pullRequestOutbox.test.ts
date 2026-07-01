import { describe, expect, it, vi } from 'vitest';
import { enqueuePrOpenJobs } from './application/pullRequestOutbox.js';
import type { Db } from './types.js';

describe('pull request outbox', () => {
  it('passes exactly the run evidence snapshot to the PR planner', async () => {
    const evidence = [{
      sourceKey: 'project.decisions',
      provider: 'agentboard-context',
      kind: 'decision' as const,
      id: 'adr-1',
      title: 'ADR-1',
      content: 'Use existing auth pattern.',
      score: 0.9,
    }];
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [{ id: 'task-1', title: 'Task title', project_id: 'project-1' }] })
      .mockResolvedValueOnce({
        rows: [{
          id: 'snapshot-1',
          project_id: 'project-1',
          run_id: 'run-1',
          task_id: 'task-1',
          source_keys: ['project.decisions'],
          evidence,
          documentation: [],
          metadata: {},
          created_at: new Date('2026-06-25T10:00:00Z'),
        }],
      })
      .mockResolvedValueOnce({ rows: [{ id: 'integration-1', config: { repository: 'acme/api' } }] })
      .mockResolvedValueOnce({
        rows: [prJobRow()],
      })
      .mockResolvedValueOnce({
        rows: [eventRow({ type: 'pr.open_queued' })],
      })
      .mockResolvedValueOnce({
        rows: [eventRow()],
      });
    const db = { query } as unknown as Db;
    const plan = vi.fn(() => ({
      repository: 'acme/api',
      baseBranch: 'main',
      headBranch: 'agentboard/1-run',
      title: '1: Task title',
      body: 'body',
    }));

    await enqueuePrOpenJobs(db, {
      provider: 'github_prs',
      projectId: 'project-1',
      taskKey: '1',
      runId: 'run-1',
      head: { branch: 'agentboard/1-run', sha: 'abc123' },
      actor: 'runner',
      plan,
    });

    expect(plan).toHaveBeenCalledWith(expect.objectContaining({ evidence }));
  });
});

function prJobRow() {
  const now = new Date('2026-06-25T10:00:00Z');
  return {
    id: 'job-1',
    provider: 'github_prs',
    integration_id: 'integration-1',
    project_id: 'project-1',
    task_id: 'task-1',
    run_id: 'run-1',
    repository: 'acme/api',
    head_branch: 'agentboard/1-run',
    head_sha: 'abc123',
    base_branch: 'main',
    title: '1: Task title',
    body: 'body',
    status: 'pending',
    attempts: 0,
    next_attempt_at: now,
    last_error: null,
    external_pr_number: null,
    external_pr_url: null,
    created_at: now,
    updated_at: now,
  };
}

function eventRow(overrides: Partial<{
  id: string;
  occurred_at: Date;
  type: string;
  project_id: string | null;
  task_id: string | null;
  run_id: string | null;
  actor: string;
  payload: Record<string, unknown>;
}> = {}) {
  return {
    id: 'event-1',
    occurred_at: new Date('2026-06-25T10:00:00Z'),
    type: 'pr.open_jobs_created',
    project_id: 'project-1',
    task_id: 'task-1',
    run_id: 'run-1',
    actor: 'runner',
    payload: {},
    ...overrides,
  };
}
