import { describe, expect, it, vi } from 'vitest';
import {
  enqueueCommentMirrorJobsForComment,
  type CapabilityAdapter,
  type Comment,
  type Db,
  type Task,
} from './index.js';

describe('comment mirror application helpers', () => {
  it('queues mirror jobs only for adapters that accept the comment', async () => {
    const now = new Date('2026-06-22T10:00:00Z');
    const query = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('INSERT INTO comment_mirror_jobs')) {
        return {
          rows: [{
            id: `job-${params[0]}`,
            provider: params[0],
            task_id: params[1],
            comment_id: params[2],
            author: params[3],
            body: params[4],
            status: 'pending',
            attempts: 0,
            next_attempt_at: now,
            last_error: null,
            created_at: now,
            updated_at: now,
          }],
        };
      }
      if (sql.includes('INSERT INTO events')) {
        return {
          rows: [{
            id: '1',
            occurred_at: now,
            type: params[0],
            project_id: params[1],
            task_id: params[2],
            run_id: params[3],
            actor: params[4],
            payload: JSON.parse(String(params[5])),
          }],
        };
      }
      return { rows: [] };
    });
    const db = { query } as unknown as Db;
    const task: Task = {
      id: 'task-id',
      projectId: 'project-id',
      key: 'AB-1',
      title: 'Task',
      description: '',
      state: 'ready',
      metadata: {},
      externalProvider: 'jira',
      externalId: 'AB-1',
      externalDeletedAt: null,
      claimedBy: null,
      leaseExpiresAt: null,
      createdAt: now,
      updatedAt: now,
    };
    const comment: Comment = {
      id: 'comment-id',
      taskId: task.id,
      author: 'worker',
      body: 'Done',
      externalId: null,
      createdAt: now,
    };
    const adapters: CapabilityAdapter[] = [
      {
        provider: 'jira',
        displayName: 'Jira',
        kind: 'work_items',
        supportsProjectIntegration: true,
        capabilities: {
          comments: {
            canMirror: () => true,
            mirror: async () => {},
          },
        },
      },
      {
        provider: 'github_prs',
        displayName: 'GitHub PRs',
        kind: 'source_control',
        supportsProjectIntegration: true,
        capabilities: {
          comments: {
            canMirror: () => false,
            mirror: async () => {},
          },
        },
      },
    ];

    const jobs = await enqueueCommentMirrorJobsForComment(db, {
      task,
      comment,
      author: comment.author,
      body: comment.body,
      commentAdapters: adapters,
    });

    expect(jobs.map(job => job.provider)).toEqual(['jira']);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO comment_mirror_jobs'),
      ['jira', task.id, comment.id, comment.author, comment.body]
    );
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO events'),
      expect.arrayContaining(['comment.mirror_queued', null, task.id])
    );
  });
});
