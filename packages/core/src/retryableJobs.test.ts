import { describe, expect, it, vi } from 'vitest';
import type { Db } from './types.js';
import { MAX_OUTBOX_ATTEMPTS, OUTBOX_STALE_RUNNING_INTERVAL } from './outboxIssues.js';
import {
  claimRetryableJobs,
  enqueueRetryableJob,
  markRetryableJobFailed,
  markRetryableJobSucceeded,
} from './retryableJobs.js';

describe('retryable job helpers', () => {
  it('enqueues jobs with parameterized values', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ id: 'job-1' }] });
    const db = { query } as unknown as Db;

    const row = await enqueueRetryableJob<{ id: string }>(db, {
      table: 'documentation_publish_jobs',
      columns: ['project_id', 'integration_id', 'publish_key'],
      values: ['project-1', 'integration-1', 'docs:adr'],
      returningSql: 'id',
    });

    expect(row).toEqual({ id: 'job-1' });
    expect(query).toHaveBeenCalledWith(
      `INSERT INTO documentation_publish_jobs (project_id, integration_id, publish_key)
     VALUES ($1, $2, $3)
     RETURNING id`,
      ['project-1', 'integration-1', 'docs:adr']
    );
  });

  it('returns insert metadata and can fall back to an existing row after conflict', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 'job-1', provider: 'jira' }] });
    const db = { query } as unknown as Db;

    const result = await enqueueRetryableJob<{ id: string; provider: string }>(db, {
      table: 'comment_mirror_jobs',
      columns: ['provider', 'task_id', 'comment_id', 'author', 'body'],
      values: ['jira', 'task-1', 'comment-1', 'worker', 'done'],
      onConflictDoNothing: true,
      selectExistingSql: `SELECT *
     FROM comment_mirror_jobs
     WHERE provider = $1 AND comment_id = $2`,
      selectExistingParams: ['jira', 'comment-1'],
      includeInsertMetadata: true,
    });

    expect(result).toEqual({
      row: { id: 'job-1', provider: 'jira' },
      inserted: false,
    });
    expect(query).toHaveBeenNthCalledWith(
      1,
      `INSERT INTO comment_mirror_jobs (provider, task_id, comment_id, author, body)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT DO NOTHING
     RETURNING *`,
      ['jira', 'task-1', 'comment-1', 'worker', 'done']
    );
    expect(query).toHaveBeenNthCalledWith(
      2,
      `SELECT *
     FROM comment_mirror_jobs
     WHERE provider = $1 AND comment_id = $2`,
      ['jira', 'comment-1']
    );
  });

  it('builds validated conflict targets for idempotent enqueue paths', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ id: 'job-1' }] });
    const db = { query } as unknown as Db;

    const result = await enqueueRetryableJob<{ id: string }>(db, {
      table: 'pr_open_jobs',
      columns: ['integration_id', 'head_branch'],
      values: ['integration-1', 'agentboard/AB-1-abc12345'],
      onConflictDoNothing: true,
      conflictColumns: ['integration_id', 'head_branch'],
      includeInsertMetadata: true,
    });

    expect(result.inserted).toBe(true);
    expect(query).toHaveBeenCalledWith(
      `INSERT INTO pr_open_jobs (integration_id, head_branch)
     VALUES ($1, $2)
     ON CONFLICT (integration_id, head_branch) DO NOTHING
     RETURNING *`,
      ['integration-1', 'agentboard/AB-1-abc12345']
    );
  });

  it('rejects malformed enqueue inputs before building SQL', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    const db = { query } as unknown as Db;

    await expect(enqueueRetryableJob(db, {
      table: 'documentation_publish_jobs',
      columns: ['project_id'],
      values: [],
    })).rejects.toThrow('columns and values length mismatch');

    await expect(enqueueRetryableJob(db, {
      table: 'documentation_publish_jobs',
      columns: ['project_id; delete from projects'],
      values: ['project-1'],
    })).rejects.toThrow('Invalid retryable job column');

    await expect(enqueueRetryableJob(db, {
      table: 'documentation_publish_jobs',
      columns: ['project_id'],
      values: ['project-1'],
      onConflictDoNothing: true,
      conflictColumns: ['project_id) do update set status = pending --'],
    })).rejects.toThrow('Invalid retryable job conflict column');

    expect(query).not.toHaveBeenCalled();
  });

  it('builds claim SQL with the shared attempt ceiling and stale-running recovery', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ id: 'job-1' }] });
    const db = { query } as unknown as Db;

    const rows = await claimRetryableJobs<{ id: string }>(db, {
      table: 'comment_mirror_jobs',
      whereSql: 'provider = $1',
      params: ['jira'],
      limit: 10,
      fromSql: 'tasks t, projects p',
      joinWhereSql: 'AND t.id = j.task_id\n       AND p.id = t.project_id',
      returningSql: 'j.id',
    });

    expect(rows).toEqual([{ id: 'job-1' }]);
    const [sql, params] = query.mock.calls[0] ?? [];
    expect(String(sql)).toContain('FROM comment_mirror_jobs');
    expect(String(sql)).toContain('attempts < $2');
    expect(String(sql)).toContain("status in ('pending', 'failed')");
    expect(String(sql)).toContain('updated_at < now() - $3::interval');
    expect(String(sql)).toContain('LIMIT $4');
    expect(params).toEqual(['jira', MAX_OUTBOX_ATTEMPTS, OUTBOX_STALE_RUNNING_INTERVAL, 10]);
  });

  it('marks failed jobs with a parameterized retry delay', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    const db = { query } as unknown as Db;

    await markRetryableJobFailed(db, 'pr_open_jobs', 'job-1', 'boom');

    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("next_attempt_at = now() + $3::interval"),
      ['job-1', 'boom', '5 minutes']
    );
  });

  it('keeps success updates ordered safely when extra columns are set', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    const db = { query } as unknown as Db;

    await markRetryableJobSucceeded(db, {
      table: 'documentation_publish_jobs',
      jobId: 'job-1',
      extraSetSql: 'confluence_page_id = $2',
      params: ['page-123'],
    });

    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("last_error = NULL,\n         confluence_page_id = $2"),
      ['job-1', 'page-123']
    );
  });
});
