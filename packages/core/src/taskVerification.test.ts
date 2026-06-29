import { describe, expect, it, vi } from 'vitest';
import { recordAttendedVerification } from './index.js';
import type { Db } from './types.js';

describe('recordAttendedVerification', () => {
  it('attaches attended verification to the run identified by an agentboard branch', async () => {
    const db = fakeDb([
      { rows: [taskRow()] },
      { rows: [{ id: '1234abcd-0000-4000-8000-000000000001' }] },
      { rows: [eventRow()] },
    ]);

    await recordAttendedVerification(db as never, {
      projectId: 'project-1',
      taskKey: 'SOFT-1',
      reportedBy: 'alice',
      branch: 'agentboard/SOFT-1-1234abcd',
      verification: {
        passed: true,
        command: 'pnpm test',
        exitCode: 0,
        timedOut: false,
      },
    });

    expect(db.query).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining("replace(id::text, '-', '') LIKE $2"),
      ['task-1', '1234abcd%'],
    );
    const insertParams = db.query.mock.calls[2]![1] as unknown[];
    expect(insertParams[3]).toBe('1234abcd-0000-4000-8000-000000000001');
    expect(JSON.parse(String(insertParams[5]))).toMatchObject({
      source: 'attended-cli',
      trust: 'self_reported',
      branch: 'agentboard/SOFT-1-1234abcd',
      runIdPrefix: '1234abcd',
      reportedBy: 'alice',
      principal: 'alice',
    });
  });
});

function fakeDb(results: Array<{ rows: unknown[] }>): Db & { query: ReturnType<typeof vi.fn> } {
  return {
    query: vi.fn(async () => {
      const result = results.shift();
      if (!result) throw new Error('Unexpected query');
      return result;
    }),
  } as unknown as Db & { query: ReturnType<typeof vi.fn> };
}

function taskRow() {
  const now = new Date('2026-01-01T00:00:00Z');
  return {
    id: 'task-1',
    project_id: 'project-1',
    key: 'SOFT-1',
    title: 'Implement feature',
    description: '',
    state: 'in-progress',
    external_provider: null,
    external_id: null,
    external_deleted_at: null,
    claimed_by: null,
    lease_expires_at: null,
    created_at: now,
    updated_at: now,
  };
}

function eventRow() {
  return {
    id: 'event-1',
    occurred_at: new Date('2026-01-01T00:00:00Z'),
    type: 'workflow.verify_passed',
    project_id: 'project-1',
    task_id: 'task-1',
    run_id: '1234abcd-0000-4000-8000-000000000001',
    actor: 'alice',
    payload: {},
  };
}
