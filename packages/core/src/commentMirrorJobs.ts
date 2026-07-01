import type {
  ClaimedCommentMirrorJob,
  CommentMirrorJob,
  CommentMirrorJobStatus,
  Db,
  Task,
} from './types.js';
import { appendEvent } from './events.js';
import {
  claimRetryableJobs,
  enqueueRetryableJob,
  markRetryableJobFailed,
  markRetryableJobSucceeded,
} from './retryableJobs.js';

type CommentMirrorJobRow = {
  id: string;
  provider: string;
  task_id: string;
  comment_id: string | null;
  author: string;
  body: string;
  status: CommentMirrorJobStatus;
  attempts: number;
  next_attempt_at: Date;
  last_error: string | null;
  created_at: Date;
  updated_at: Date;
};

type ClaimedCommentMirrorJobRow = {
  job_id: string;
  provider: string;
  job_task_id: string;
  comment_id: string | null;
  author: string;
  body: string;
  status: CommentMirrorJobStatus;
  attempts: number;
  next_attempt_at: Date;
  last_error: string | null;
  job_created_at: Date;
  job_updated_at: Date;
  task_id: string;
  task_project_id: string;
  task_key: string;
  task_title: string;
  task_description: string;
  task_state: string;
  task_metadata: unknown;
  task_external_provider: string | null;
  task_external_id: string | null;
  task_external_deleted_at: Date | null;
  task_claimed_by: string | null;
  task_lease_expires_at: Date | null;
  task_created_at: Date;
  task_updated_at: Date;
  project_id: string;
};

export interface CommentMirrorJobInput {
  provider: string;
  taskId: string;
  commentId?: string | null;
  author: string;
  body: string;
}

function rowToJob(row: CommentMirrorJobRow): CommentMirrorJob {
  return {
    id: row.id,
    provider: row.provider,
    taskId: row.task_id,
    commentId: row.comment_id,
    author: row.author,
    body: row.body,
    status: row.status,
    attempts: row.attempts,
    nextAttemptAt: row.next_attempt_at,
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToTask(row: ClaimedCommentMirrorJobRow): Task {
  return {
    id: row.task_id,
    projectId: row.task_project_id,
    key: row.task_key,
    title: row.task_title,
    description: row.task_description,
    state: row.task_state,
    metadata: row.task_metadata && typeof row.task_metadata === 'object' && !Array.isArray(row.task_metadata)
      ? row.task_metadata as Record<string, unknown>
      : {},
    externalProvider: row.task_external_provider,
    externalId: row.task_external_id,
    externalDeletedAt: row.task_external_deleted_at,
    claimedBy: row.task_claimed_by,
    leaseExpiresAt: row.task_lease_expires_at,
    createdAt: row.task_created_at,
    updatedAt: row.task_updated_at,
  };
}

function rowToClaimedJob(row: ClaimedCommentMirrorJobRow): ClaimedCommentMirrorJob {
  return {
    id: row.job_id,
    provider: row.provider,
    taskId: row.job_task_id,
    commentId: row.comment_id,
    author: row.author,
    body: row.body,
    status: row.status,
    attempts: row.attempts,
    nextAttemptAt: row.next_attempt_at,
    lastError: row.last_error,
    createdAt: row.job_created_at,
    updatedAt: row.job_updated_at,
    projectId: row.project_id,
    task: rowToTask(row),
  };
}

export async function enqueueCommentMirrorJob(
  db: Db,
  input: CommentMirrorJobInput
): Promise<CommentMirrorJob> {
  const { row, inserted } = await enqueueRetryableJob<CommentMirrorJobRow>(db, {
    table: 'comment_mirror_jobs',
    columns: ['provider', 'task_id', 'comment_id', 'author', 'body'],
    values: [
      input.provider,
      input.taskId,
      input.commentId ?? null,
      input.author,
      input.body,
    ],
    onConflictDoNothing: true,
    selectExistingSql: `SELECT *
     FROM comment_mirror_jobs
     WHERE provider = $1 AND comment_id = $2`,
    selectExistingParams: [input.provider, input.commentId ?? null],
    includeInsertMetadata: true,
  });

  const job = rowToJob(row);
  if (inserted) {
    await appendEvent(db, {
      type: 'comment.mirror_queued',
      taskId: input.taskId,
      actor: 'system',
      payload: {
        provider: input.provider,
        commentId: input.commentId ?? null,
        jobId: job.id,
      },
    });
  }
  return job;
}

export async function claimCommentMirrorJobs(
  db: Db,
  provider: string,
  limit = 10
): Promise<ClaimedCommentMirrorJob[]> {
  const rows = await claimRetryableJobs<ClaimedCommentMirrorJobRow>(db, {
    table: 'comment_mirror_jobs',
    whereSql: 'provider = $1',
    params: [provider],
    limit,
    fromSql: 'tasks t, projects p',
    joinWhereSql: 'AND t.id = j.task_id\n       AND p.id = t.project_id',
    returningSql: `j.id AS job_id,
       j.provider,
       j.task_id AS job_task_id,
       j.comment_id,
       j.author,
       j.body,
       j.status,
       j.attempts,
       j.next_attempt_at,
       j.last_error,
       j.created_at AS job_created_at,
       j.updated_at AS job_updated_at,
       t.id AS task_id,
       t.project_id AS task_project_id,
       t.key AS task_key,
       t.title AS task_title,
       t.description AS task_description,
       t.state AS task_state,
       t.metadata AS task_metadata,
       t.external_provider AS task_external_provider,
       t.external_id AS task_external_id,
       t.external_deleted_at AS task_external_deleted_at,
       t.claimed_by AS task_claimed_by,
       t.lease_expires_at AS task_lease_expires_at,
       t.created_at AS task_created_at,
       t.updated_at AS task_updated_at,
       p.id AS project_id`,
  });
  return rows.map(rowToClaimedJob);
}

export async function markCommentMirrorJobSucceeded(db: Db, jobId: string): Promise<void> {
  await markRetryableJobSucceeded(db, {
    table: 'comment_mirror_jobs',
    jobId,
  });
}

export async function markCommentMirrorJobFailed(
  db: Db,
  jobId: string,
  error: string
): Promise<void> {
  await markRetryableJobFailed(db, 'comment_mirror_jobs', jobId, error);
}
