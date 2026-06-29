import type {
  ClaimedWorkItemTransitionJob,
  Db,
  Task,
  WorkItemTransitionJob,
  WorkItemTransitionJobStatus,
} from './types.js';
import { appendEvent } from './events.js';
import { MAX_OUTBOX_ATTEMPTS, OUTBOX_STALE_RUNNING_INTERVAL } from './outboxIssues.js';

type WorkItemTransitionJobRow = {
  id: string;
  provider: string;
  project_id: string;
  task_id: string;
  from_state: string;
  to_state: string;
  requested_by: string;
  status: WorkItemTransitionJobStatus;
  attempts: number;
  next_attempt_at: Date;
  last_error: string | null;
  created_at: Date;
  updated_at: Date;
};

type ClaimedWorkItemTransitionJobRow = WorkItemTransitionJobRow & {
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
};

export interface WorkItemTransitionJobInput {
  provider: string;
  projectId: string;
  taskId: string;
  fromState: string;
  toState: string;
  requestedBy: string;
}

function rowToJob(row: WorkItemTransitionJobRow): WorkItemTransitionJob {
  return {
    id: row.id,
    provider: row.provider,
    projectId: row.project_id,
    taskId: row.task_id,
    fromState: row.from_state,
    toState: row.to_state,
    requestedBy: row.requested_by,
    status: row.status,
    attempts: row.attempts,
    nextAttemptAt: row.next_attempt_at,
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToTask(row: ClaimedWorkItemTransitionJobRow): Task {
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

function rowToClaimedJob(row: ClaimedWorkItemTransitionJobRow): ClaimedWorkItemTransitionJob {
  return {
    ...rowToJob(row),
    task: rowToTask(row),
  };
}

export async function enqueueWorkItemTransitionJob(
  db: Db,
  input: WorkItemTransitionJobInput
): Promise<WorkItemTransitionJob> {
  const res = await db.query<WorkItemTransitionJobRow>(
    `INSERT INTO work_item_transition_jobs
       (provider, project_id, task_id, from_state, to_state, requested_by)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING *`,
    [
      input.provider,
      input.projectId,
      input.taskId,
      input.fromState,
      input.toState,
      input.requestedBy,
    ]
  );
  const job = rowToJob(res.rows[0]!);
  await appendEvent(db, {
    type: 'external_work.transition_queued',
    projectId: input.projectId,
    taskId: input.taskId,
    actor: 'system',
    payload: {
      provider: input.provider,
      jobId: job.id,
      from: input.fromState,
      to: input.toState,
      requestedBy: input.requestedBy,
    },
  });
  return job;
}

export async function claimWorkItemTransitionJobs(
  db: Db,
  provider: string,
  limit = 10
): Promise<ClaimedWorkItemTransitionJob[]> {
  const res = await db.query<ClaimedWorkItemTransitionJobRow>(
    `WITH selected AS (
       SELECT id
       FROM work_item_transition_jobs
       WHERE provider = $1
         AND attempts < ${MAX_OUTBOX_ATTEMPTS}
         AND (
           (status in ('pending', 'failed') AND next_attempt_at <= now())
           OR (status = 'running' AND updated_at < now() - interval '${OUTBOX_STALE_RUNNING_INTERVAL}')
         )
       ORDER BY created_at
       FOR UPDATE SKIP LOCKED
       LIMIT $2
     )
     UPDATE work_item_transition_jobs j
     SET status = 'running',
         attempts = attempts + 1,
         updated_at = now()
     FROM selected, tasks t
     WHERE j.id = selected.id
       AND t.id = j.task_id
     RETURNING
       j.*,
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
       t.updated_at AS task_updated_at`,
    [provider, limit]
  );
  return res.rows.map(rowToClaimedJob);
}

export async function markWorkItemTransitionJobSucceeded(db: Db, jobId: string): Promise<void> {
  await db.query(
    `UPDATE work_item_transition_jobs
     SET status = 'succeeded',
         last_error = NULL,
         updated_at = now()
     WHERE id = $1`,
    [jobId]
  );
}

export async function markWorkItemTransitionJobFailed(
  db: Db,
  jobId: string,
  error: string
): Promise<void> {
  await db.query(
    `UPDATE work_item_transition_jobs
     SET status = 'failed',
         last_error = $2,
         next_attempt_at = now() + interval '5 minutes',
         updated_at = now()
     WHERE id = $1`,
    [jobId, error]
  );
}

