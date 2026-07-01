import { describe, expect, it, vi } from 'vitest';
import { exportProjectAuditEvents } from './index.js';
import type { Db } from './types.js';

describe('project audit export', () => {
  it('projects event log rows into audit records with target and result', async () => {
    const now = new Date('2026-06-25T10:00:00Z');
    const query = vi.fn(async () => ({
      rows: [
        eventRow({ id: '1', occurred_at: now, type: 'policy.blocked', actor: 'alice', payload: { reasons: ['missing_green_verify'] } }),
        eventRow({ id: '2', occurred_at: now, type: 'workflow.verify_passed', actor: 'runner', payload: { passed: true } }),
      ],
    }));
    const db = { query } as unknown as Db;

    const audit = await exportProjectAuditEvents(db, {
      projectId: 'project-1',
      actor: 'alice',
      since: new Date('2026-06-01T00:00:00Z'),
      limit: 50,
    });

    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('FROM events'),
      ['project-1', 'alice', new Date('2026-06-01T00:00:00Z'), 50]
    );
    expect(audit[0]).toMatchObject({
      id: '1',
      actor: 'alice',
      action: 'policy.blocked',
      target: { projectId: 'project-1', taskId: 'task-1', runId: null },
      result: 'blocked',
      payload: { reasons: ['missing_green_verify'] },
    });
    expect(audit[1]).toMatchObject({
      action: 'workflow.verify_passed',
      result: 'succeeded',
    });
  });
});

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
    id: '1',
    occurred_at: new Date('2026-06-25T10:00:00Z'),
    type: 'task.state_changed',
    project_id: 'project-1',
    task_id: 'task-1',
    run_id: null,
    actor: 'alice',
    payload: {},
    ...overrides,
  };
}
