import { describe, expect, it, vi } from 'vitest';
import {
  getExternalWorkItemVerificationGate,
  upsertExternalWorkItem,
} from './application/externalWorkSync.js';
import type { Db } from './types.js';

describe('external work verification gate', () => {
  it('scopes agent branch verification to the matching run prefix', async () => {
    const db = fakeDb([
      { rows: [taskRow()] },
      { rows: [{ config: workflowConfig({ requireGreenVerify: true, targetStates: ['review'] }) }] },
      { rows: [{ type: 'workflow.verify_passed' }] },
    ]);

    const gate = await getExternalWorkItemVerificationGate(db, {
      scope: { projectId: 'project-1' },
      taskKey: 'SOFT-1',
      runIdPrefix: '1234abcd',
      targetState: 'review',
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
      { rows: [{ config: workflowConfig({ requireGreenVerify: true, targetStates: ['review'] }) }] },
      { rows: [] },
    ]);

    await expect(getExternalWorkItemVerificationGate(db, {
      scope: { projectId: 'project-1' },
      taskKey: 'SOFT-1',
      runIdPrefix: '1234abcd',
      targetState: 'review',
    })).resolves.toMatchObject({
      passed: false,
      reason: 'missing_run_verification',
      lastEventType: null,
    });
  });

  it('passes without looking for verify events when the target state is outside the verify policy gate', async () => {
    const db = fakeDb([
      { rows: [taskRow()] },
      { rows: [{ config: workflowConfig({ requireGreenVerify: true, targetStates: ['done'] }) }] },
    ]);

    await expect(getExternalWorkItemVerificationGate(db, {
      scope: { projectId: 'project-1' },
      taskKey: 'SOFT-1',
      runIdPrefix: '1234abcd',
      targetState: 'review',
    })).resolves.toMatchObject({
      passed: true,
      reason: 'verify_not_required',
      lastEventType: null,
    });
    expect(db.query).toHaveBeenCalledTimes(2);
  });
});

describe('external work metadata sync', () => {
  it('replaces only automation metadata', async () => {
    const existing = taskRow({
      metadata: {
        automation: {
          autoImplement: true,
          source: { provider: 'jira', kind: 'label', value: 'old' },
        },
      },
    });
    const updated = taskRow({
      metadata: {
        automation: {
          autoImplement: true,
          source: { provider: 'jira', kind: 'label', value: 'agentboard:auto-implement' },
        },
      },
    });
    const db = fakeDb([
      { rows: [existing] },
      { rows: [existing] },
      { rows: [updated] },
      { rows: [eventRow()] },
    ]);

    const synced = await upsertExternalWorkItem(db, {
      provider: 'jira',
      externalId: 'AB-1',
      title: 'Implement',
      scope: { projectId: 'project-1', projectSlug: 'project', initialState: 'intake' },
      actor: 'jira-sync',
      metadata: {
        automation: {
          autoImplement: true,
          source: { provider: 'jira', kind: 'label', value: 'agentboard:auto-implement' },
        },
      },
    });

    expect(synced.action).toBe('unchanged');
    expect(synced.task.metadata).toEqual(updated.metadata);
    expect(JSON.parse(String(db.query.mock.calls[2]?.[1]?.[0]))).toEqual(updated.metadata);
  });

  it('removes prior automation metadata when the adapter no longer sends it', async () => {
    const existing = taskRow({
      metadata: {
        automation: {
          autoImplement: true,
          source: { provider: 'jira', kind: 'label', value: 'agentboard:auto-implement' },
        },
      },
    });
    const updated = taskRow({
      metadata: {},
    });
    const db = fakeDb([
      { rows: [existing] },
      { rows: [existing] },
      { rows: [updated] },
      { rows: [eventRow()] },
    ]);

    const synced = await upsertExternalWorkItem(db, {
      provider: 'jira',
      externalId: 'AB-1',
      title: 'Implement',
      scope: { projectId: 'project-1', projectSlug: 'project', initialState: 'intake' },
      actor: 'jira-sync',
    });

    expect(synced.action).toBe('unchanged');
    expect(synced.task.metadata).toEqual({});
    expect(JSON.parse(String(db.query.mock.calls[2]?.[1]?.[0]))).toEqual({});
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

function taskRow(overrides: Record<string, unknown> = {}) {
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
    metadata: {},
    ...overrides,
  };
}

function eventRow() {
  return {
    id: 'event-1',
    occurred_at: new Date('2026-01-01T00:00:00Z'),
    type: 'task.metadata_updated',
    project_id: 'project-1',
    task_id: 'task-1',
    run_id: null,
    actor: 'jira-sync',
    payload: {},
  };
}

function workflowConfig(input: { requireGreenVerify: boolean; targetStates?: string[] }) {
  return {
    doneState: 'done',
    states: {
      'in-progress': {
        onRunFinished: { actions: [{ type: 'artifact.validate', required: ['acceptance.json'] }] },
      },
    },
    policyGates: {
      requireGreenVerify: input.requireGreenVerify,
      targetStates: input.targetStates,
    },
  };
}
