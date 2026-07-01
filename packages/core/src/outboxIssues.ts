import type { Db } from './types.js';
import { NotFoundError } from './errors.js';
import { appendEvent } from './events.js';

/**
 * Retryable outbox jobs stop being claimed once `attempts` reaches this ceiling.
 * A job that is `failed` with
 * `attempts >= MAX_OUTBOX_ATTEMPTS` is a dead-letter: the claim queries skip it
 * forever, so it must be surfaced and retried explicitly. This constant is the
 * single source of truth shared by every claim query and the dead-letter query.
 */
export const MAX_OUTBOX_ATTEMPTS = 5;

/**
 * A job is moved to `running` while a worker processes it. If the worker crashes
 * before marking it succeeded/failed, the job stays `running` and the claim
 * queries (which only pick `pending`/`failed`) would never touch it again — a
 * silent orphan. Claim queries reclaim `running` jobs older than this interval so
 * a crash just costs one attempt, not the whole job. Kept comfortably above any
 * realistic single-job processing time.
 */
export const OUTBOX_STALE_RUNNING_INTERVAL = '15 minutes';

export type OutboxIssueKind =
  | 'comment_mirror'
  | 'documentation_publish'
  | 'semantic_memory'
  | 'pr_open'
  | 'work_item_transition';

export interface OutboxIssue {
  id: string;
  kind: OutboxIssueKind;
  projectId: string;
  provider: string | null;
  integrationId: string | null;
  taskId: string | null;
  attempts: number;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
}

type OutboxIssueRow = {
  id: string;
  kind: OutboxIssueKind;
  project_id: string;
  provider: string | null;
  integration_id: string | null;
  task_id: string | null;
  attempts: number;
  last_error: string | null;
  created_at: Date;
  updated_at: Date;
};

function rowToIssue(row: OutboxIssueRow): OutboxIssue {
  return {
    id: row.id,
    kind: row.kind,
    projectId: row.project_id,
    provider: row.provider,
    integrationId: row.integration_id,
    taskId: row.task_id,
    attempts: row.attempts,
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface ListProjectOutboxIssuesInput {
  projectId: string;
  limit?: number;
}

/**
 * Dead-lettered outbox jobs for a project across retryable post-commit effects.
 * Mirrors `listProjectMemorySyncIssues`: read-only visibility into permanent
 * failures (mirror comment, publish artifact, open PR, external transition).
 */
export async function listProjectOutboxIssues(
  db: Db,
  input: ListProjectOutboxIssuesInput
): Promise<OutboxIssue[]> {
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 200);
  const res = await db.query<OutboxIssueRow>(
    `SELECT id, kind, project_id, provider, integration_id, task_id,
            attempts, last_error, created_at, updated_at
     FROM (
       SELECT j.id, 'comment_mirror'::text AS kind, t.project_id, j.provider,
              NULL::uuid AS integration_id, j.task_id,
              j.attempts, j.last_error, j.created_at, j.updated_at
       FROM comment_mirror_jobs j
       JOIN tasks t ON t.id = j.task_id
       WHERE t.project_id = $1 AND j.status = 'failed' AND j.attempts >= $2

       UNION ALL

       SELECT j.id, 'documentation_publish'::text AS kind, j.project_id, pi.provider,
              j.integration_id, j.task_id,
              j.attempts, j.last_error, j.created_at, j.updated_at
       FROM documentation_publish_jobs j
       JOIN project_integrations pi ON pi.id = j.integration_id
       WHERE j.project_id = $1 AND j.status = 'failed' AND j.attempts >= $2

       UNION ALL

       SELECT j.id, 'semantic_memory'::text AS kind, j.project_id, NULL::text AS provider,
              NULL::uuid AS integration_id, NULL::uuid AS task_id,
              j.attempts, j.last_error, j.created_at, j.updated_at
       FROM memory_embedding_jobs j
       WHERE j.project_id = $1 AND j.status = 'failed' AND j.attempts >= $2

       UNION ALL

       SELECT j.id, 'pr_open'::text AS kind, j.project_id, j.provider,
              j.integration_id, j.task_id,
              j.attempts, j.last_error, j.created_at, j.updated_at
       FROM pr_open_jobs j
       WHERE j.project_id = $1 AND j.status = 'failed' AND j.attempts >= $2

       UNION ALL

       SELECT j.id, 'work_item_transition'::text AS kind, j.project_id, j.provider,
              NULL::uuid AS integration_id, j.task_id,
              j.attempts, j.last_error, j.created_at, j.updated_at
       FROM work_item_transition_jobs j
       WHERE j.project_id = $1 AND j.status = 'failed' AND j.attempts >= $2
     ) issues
     ORDER BY updated_at DESC
     LIMIT $3`,
    [input.projectId, MAX_OUTBOX_ATTEMPTS, limit]
  );
  return res.rows.map(rowToIssue);
}

export interface RetryProjectOutboxIssueInput {
  projectId: string;
  kind: OutboxIssueKind;
  jobId: string;
  actor?: string;
}

const RESET = `SET status = 'pending',
         attempts = 0,
         next_attempt_at = now(),
         last_error = NULL,
         updated_at = now()`;

const RETRY_QUERY: Record<OutboxIssueKind, string> = {
  // comment_mirror_jobs carries project scope through tasks; the others store it directly.
  comment_mirror: `UPDATE comment_mirror_jobs j
     ${RESET}
     FROM tasks t
     WHERE j.id = $1 AND t.id = j.task_id AND t.project_id = $2
       AND j.status = 'failed' AND j.attempts >= $3
     RETURNING j.id, 'comment_mirror'::text AS kind, t.project_id, j.provider,
               NULL::uuid AS integration_id, j.task_id,
               j.attempts, j.last_error, j.created_at, j.updated_at`,
  documentation_publish: `UPDATE documentation_publish_jobs j
     ${RESET}
     FROM project_integrations pi
     WHERE j.id = $1 AND pi.id = j.integration_id AND j.project_id = $2
       AND j.status = 'failed' AND j.attempts >= $3
     RETURNING j.id, 'documentation_publish'::text AS kind, j.project_id, pi.provider,
               j.integration_id, j.task_id,
               j.attempts, j.last_error, j.created_at, j.updated_at`,
  semantic_memory: `UPDATE memory_embedding_jobs j
     ${RESET}
     WHERE j.id = $1 AND j.project_id = $2
       AND j.status = 'failed' AND j.attempts >= $3
     RETURNING j.id, 'semantic_memory'::text AS kind, j.project_id, NULL::text AS provider,
               NULL::uuid AS integration_id, NULL::uuid AS task_id,
               j.attempts, j.last_error, j.created_at, j.updated_at`,
  pr_open: `UPDATE pr_open_jobs j
     ${RESET}
     WHERE j.id = $1 AND j.project_id = $2
       AND j.status = 'failed' AND j.attempts >= $3
     RETURNING j.id, 'pr_open'::text AS kind, j.project_id, j.provider,
               j.integration_id, j.task_id,
               j.attempts, j.last_error, j.created_at, j.updated_at`,
  work_item_transition: `UPDATE work_item_transition_jobs j
     ${RESET}
     WHERE j.id = $1 AND j.project_id = $2
       AND j.status = 'failed' AND j.attempts >= $3
     RETURNING j.id, 'work_item_transition'::text AS kind, j.project_id, j.provider,
               NULL::uuid AS integration_id, j.task_id,
               j.attempts, j.last_error, j.created_at, j.updated_at`,
};

/**
 * Reset a dead-lettered job back to `pending` with a fresh attempt budget so the
 * outbox worker picks it up again. Scoped to the project to prevent cross-project
 * retries; only jobs that are actually dead-lettered (failed + exhausted) qualify.
 */
export async function retryProjectOutboxIssue(
  db: Db,
  input: RetryProjectOutboxIssueInput
): Promise<OutboxIssue> {
  const sql = RETRY_QUERY[input.kind];
  if (!sql) {
    throw new NotFoundError(`Unknown outbox issue kind '${input.kind}'`);
  }

  const res = await db.query<OutboxIssueRow>(sql, [
    input.jobId,
    input.projectId,
    MAX_OUTBOX_ATTEMPTS,
  ]);

  const row = res.rows[0];
  if (!row) {
    throw new NotFoundError(`Outbox issue '${input.jobId}' not found`);
  }

  const issue = rowToIssue(row);
  await appendEvent(db, {
    type: 'outbox.issue_retried',
    projectId: issue.projectId,
    taskId: issue.taskId ?? undefined,
    actor: input.actor ?? 'system',
    payload: {
      kind: issue.kind,
      jobId: issue.id,
    },
  });
  return issue;
}
