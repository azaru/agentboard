import { describe, expect, it, vi } from 'vitest';
import {
  getTaskByExternal,
  type Db,
} from './index.js';

describe('task external lookup', () => {
  it('scopes provider external ids by project when requested', async () => {
    const now = new Date('2026-06-22T10:00:00Z');
    const query = vi.fn(async () => ({
      rows: [{
        id: 'task-id',
        project_id: 'project-id',
        key: 'AB-1',
        title: 'Task',
        description: '',
        state: 'todo',
        external_provider: 'jira',
        external_id: 'AB-1',
        external_deleted_at: null,
        claimed_by: null,
        lease_expires_at: null,
        created_at: now,
        updated_at: now,
      }],
    }));
    const db = { query } as unknown as Db;

    const task = await getTaskByExternal(db, 'jira', 'AB-1', { projectId: 'project-id' });

    expect(task?.id).toBe('task-id');
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('tasks.project_id = $3'),
      ['jira', 'AB-1', 'project-id']
    );
  });
});
