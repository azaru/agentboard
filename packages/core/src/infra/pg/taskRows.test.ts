import { describe, expect, it, vi } from 'vitest';
import {
  allocateProjectTaskKey,
  claimTaskRow,
  completeTaskRow,
  insertTaskRow,
  insertTaskRowIfAbsent,
  markTaskExternalDeletedRow,
  moveTaskRowToState,
  queryClaimableTaskRow,
  queryCheckedChecklistItems,
  queryProjectTaskRow,
  queryProjectWorkflowConfig,
  queryTaskRowsByFilter,
  queryTaskRowByExternal,
  releaseTaskRow,
  restoreTaskExternalRow,
  rowToTask,
  updateTaskMetadataRow,
  type TaskRow,
} from './taskRows.js';
import type { Db } from '../../types.js';

describe('task row mapper', () => {
  it('maps snake_case task rows to domain tasks', () => {
    const now = new Date('2026-07-01T08:00:00.000Z');
    expect(rowToTask(taskRow({
      metadata: { automation: { autoImplement: true } },
      created_at: now,
      updated_at: now,
    }))).toMatchObject({
      id: 'task-id',
      projectId: 'project-id',
      key: '1',
      metadata: { automation: { autoImplement: true } },
      externalProvider: 'jira',
      externalId: 'JIRA-1',
      createdAt: now,
      updatedAt: now,
    });
  });

  it('queries project-scoped task rows through the pg boundary', async () => {
    const now = new Date('2026-07-01T08:00:00.000Z');
    const row = taskRow({ created_at: now, updated_at: now });
    const query = vi.fn(async () => ({ rows: [row] }));
    const db = { query } as unknown as Db;

    await expect(queryProjectTaskRow(db, { projectId: 'project-id', taskKey: '1' }, 'FOR UPDATE'))
      .resolves.toEqual(row);
    expect(query).toHaveBeenCalledWith(
      'SELECT * FROM tasks WHERE project_id = $1 AND key = $2 FOR UPDATE',
      ['project-id', '1'],
    );
  });

  it('allocates project task keys through project_workflow', async () => {
    const query = vi.fn(async () => ({ rows: [{ next_task_seq: 42 }] }));
    const tx = { query } as never;

    await expect(allocateProjectTaskKey(tx, 'project-id')).resolves.toBe('42');
    expect(query).toHaveBeenCalledWith(
      `UPDATE project_workflow SET next_task_seq = next_task_seq + 1, updated_at = now()
     WHERE project_id = $1 RETURNING next_task_seq`,
      ['project-id'],
    );
  });

  it('queries project workflow config by project id', async () => {
    const config = {
      name: 'workflow',
      initialState: 'ready',
      doneState: 'done',
      states: { ready: {}, done: {} },
    };
    const query = vi.fn(async () => ({ rows: [{ config }] }));
    const db = { query } as unknown as Db;

    await expect(queryProjectWorkflowConfig(db, 'project-id')).resolves.toEqual(config);
    expect(query).toHaveBeenCalledWith(
      'SELECT config FROM project_workflow WHERE project_id = $1',
      ['project-id'],
    );
  });

  it('inserts task rows with normalized metadata', async () => {
    const row = taskRow();
    const query = vi.fn(async () => ({ rows: [row] }));
    const tx = { query } as never;
    const input = {
      projectId: 'project-id',
      key: '1',
      title: 'Task',
      description: '',
      state: 'ready',
      externalProvider: 'jira',
      externalId: 'JIRA-1',
      metadata: { automation: { autoImplement: true } },
    };

    await expect(insertTaskRow(tx, input)).resolves.toEqual(row);
    await expect(insertTaskRowIfAbsent(tx, input)).resolves.toEqual(row);

    const calls = query.mock.calls as unknown as Array<[string, unknown[]]>;
    expect(calls[0]?.[0]).toContain('INSERT INTO tasks');
    expect(calls[0]?.[1]).toEqual([
      'project-id',
      '1',
      'Task',
      '',
      'ready',
      'jira',
      'JIRA-1',
      JSON.stringify({ automation: { autoImplement: true } }),
    ]);
    expect(calls[1]?.[0]).toContain('ON CONFLICT DO NOTHING');
  });

  it('updates task metadata by project key', async () => {
    const row = taskRow({ metadata: { automation: { autoImplement: true } } });
    const query = vi.fn(async () => ({ rows: [row] }));
    const db = { query } as unknown as Db;

    await expect(updateTaskMetadataRow(
      db,
      { projectId: 'project-id', taskKey: '1' },
      { automation: { autoImplement: true } },
    )).resolves.toEqual(row);

    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('SET metadata = $1, updated_at = now()'),
      [JSON.stringify({ automation: { autoImplement: true } }), 'project-id', '1'],
    );
  });

  it('queries external task rows with project scope', async () => {
    const row = taskRow();
    const query = vi.fn(async () => ({ rows: [row] }));
    const db = { query } as unknown as Db;

    await expect(queryTaskRowByExternal(db, 'jira', 'JIRA-1', { projectId: 'project-id' }))
      .resolves.toEqual(row);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('tasks.project_id = $3'),
      ['jira', 'JIRA-1', 'project-id'],
    );
  });

  it('queries task rows with list filters', async () => {
    const row = taskRow();
    const query = vi.fn(async () => ({ rows: [row] }));
    const db = { query } as unknown as Db;

    await expect(queryTaskRowsByFilter(db, {
      state: 'ready',
      claimedBy: 'worker-1',
      externalProvider: 'jira',
      projectId: 'project-id',
    })).resolves.toEqual([row]);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('state = $1 AND claimed_by = $2 AND external_provider = $3 AND project_id = $4 AND external_deleted_at IS NULL'),
      ['ready', 'worker-1', 'jira', 'project-id'],
    );
  });

  it('queries claimable task rows with metadata filters', async () => {
    const row = taskRow();
    const query = vi.fn(async () => ({ rows: [row] }));
    const tx = { query } as never;

    await expect(queryClaimableTaskRow(tx, {
      projectId: 'project-id',
      state: 'ready',
      metadataFilter: { automation: { autoImplement: true } },
    })).resolves.toEqual(row);

    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('metadata @> \'{"automation":{"autoImplement":true}}\'::jsonb'),
      ['project-id', 'ready'],
    );
  });

  it('queries checked checklist items for transition gates', async () => {
    const query = vi.fn(async () => ({ rows: [{ item: 'qa' }, { item: 'docs' }] }));
    const db = { query } as unknown as Db;

    await expect(queryCheckedChecklistItems(db, 'task-id')).resolves.toEqual(new Set(['qa', 'docs']));
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("type = 'checklist.item_checked'"),
      ['task-id'],
    );
  });

  it('moves, claims, releases, and completes task rows', async () => {
    const row = taskRow();
    const query = vi.fn(async () => ({ rows: [row] }));
    const db = { query } as unknown as Db;
    const tx = { query } as never;

    await expect(moveTaskRowToState(tx, 'task-id', 'in-progress')).resolves.toEqual(row);
    await expect(claimTaskRow(tx, {
      taskId: 'task-id',
      state: 'in-progress',
      worker: 'worker-1',
      ttlSeconds: 600,
    })).resolves.toEqual(row);
    await expect(releaseTaskRow(db, { projectId: 'project-id', taskKey: '1' }, 'worker-1'))
      .resolves.toEqual(row);
    await expect(completeTaskRow(tx, 'task-id', 'done')).resolves.toEqual(row);

    const calls = query.mock.calls as unknown as Array<[string, unknown[]]>;
    expect(calls[0]?.[0]).toContain('UPDATE tasks SET state = $1');
    expect(calls[0]?.[1]).toEqual(['in-progress', 'task-id']);
    expect(calls[1]?.[0]).toContain('claimed_by = $2');
    expect(calls[1]?.[0]).toContain('external_deleted_at IS NULL');
    expect(calls[1]?.[1]).toEqual(['in-progress', 'worker-1', 600, 'task-id']);
    expect(calls[2]?.[0]).toContain('claimed_by = NULL, lease_expires_at = NULL');
    expect(calls[2]?.[1]).toEqual(['project-id', '1', 'worker-1']);
    expect(calls[3]?.[0]).toContain('SET state = $1, claimed_by = NULL');
    expect(calls[3]?.[1]).toEqual(['done', 'task-id']);
  });

  it('marks and restores external task rows with scoped updates', async () => {
    const row = taskRow();
    const query = vi.fn(async () => ({ rows: [row] }));
    const db = { query } as unknown as Db;

    await expect(markTaskExternalDeletedRow(db, 'jira', 'JIRA-1', { projectId: 'project-id' }))
      .resolves.toEqual(row);
    await expect(restoreTaskExternalRow(db, 'jira', 'JIRA-1', { projectId: 'project-id' }))
      .resolves.toEqual(row);

    const calls = query.mock.calls as unknown as Array<[string, unknown[]]>;
    expect(calls[0]?.[0]).toContain('SET external_deleted_at = COALESCE(external_deleted_at, now())');
    expect(calls[0]?.[1]).toEqual(['jira', 'JIRA-1', 'project-id']);
    expect(calls[1]?.[0]).toContain('SET external_deleted_at = NULL');
    expect(calls[1]?.[1]).toEqual(['jira', 'JIRA-1', 'project-id']);
  });
});

function taskRow(overrides: Partial<TaskRow> = {}): TaskRow {
  const now = new Date('2026-07-01T08:00:00.000Z');
  return {
    id: 'task-id',
    project_id: 'project-id',
    key: '1',
    title: 'Task',
    description: 'Description',
    state: 'ready',
    metadata: {},
    external_provider: 'jira',
    external_id: 'JIRA-1',
    external_deleted_at: null,
    claimed_by: null,
    lease_expires_at: null,
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}
