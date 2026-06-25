import { describe, expect, it, vi } from 'vitest';
import { getExternalWorkItemVerificationGate } from './application/externalWorkSync.js';
import type { Db } from './types.js';

describe('external work verification gate', () => {
  it('scopes agent branch verification to the matching run prefix', async () => {
    const db = fakeDb([
      { rows: [taskRow()] },
      { rows: [{ config: workflowConfig({ verify: true }) }] },
      { rows: [{ type: 'workflow.verify_passed' }] },
    ]);

    const gate = await getExternalWorkItemVerificationGate(db, {
      scope: { projectId: 'project-1' },
      taskKey: 'SOFT-1',
      runIdPrefix: '1234abcd',
    });

    expect(gate).toMatchObject({
      passed: true,
      reason: null,
      lastEventType: 'workflow.verify_passed',
    });
    expect(db.query).toHaveBeenNthCalledWith(
      3,
      expect.stringContaining("e.payload->>'runIdPrefix' = $4"),
      ['project-1', 'task-1', '1234abcd%', '1234abcd'],
    );
  });

  it('blocks agent branch verification when the matching run has no verify event', async () => {
    const db = fakeDb([
      { rows: [taskRow()] },
      { rows: [{ config: workflowConfig({ verify: true }) }] },
      { rows: [] },
    ]);

    await expect(getExternalWorkItemVerificationGate(db, {
      scope: { projectId: 'project-1' },
      taskKey: 'SOFT-1',
      runIdPrefix: '1234abcd',
    })).resolves.toMatchObject({
      passed: false,
      reason: 'missing_run_verification',
      lastEventType: null,
    });
  });

  it('passes without looking for verify events when the current state does not require artifact.verify', async () => {
    const db = fakeDb([
      { rows: [taskRow()] },
      { rows: [{ config: workflowConfig({ verify: false }) }] },
    ]);

    await expect(getExternalWorkItemVerificationGate(db, {
      scope: { projectId: 'project-1' },
      taskKey: 'SOFT-1',
      runIdPrefix: '1234abcd',
    })).resolves.toMatchObject({
      passed: true,
      reason: 'verify_not_required',
      lastEventType: null,
    });
    expect(db.query).toHaveBeenCalledTimes(2);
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

function workflowConfig(input: { verify: boolean }) {
  return {
    states: {
      'in-progress': {
        onRunFinished: input.verify
          ? { actions: [{ type: 'artifact.verify' }] }
          : { actions: [{ type: 'comment.mirror' }] },
      },
    },
  };
}
