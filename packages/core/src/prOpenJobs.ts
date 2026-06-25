import type { Db, PrOpenJob, PrOpenJobStatus } from './types.js';
import { appendEvent } from './events.js';
import { MAX_OUTBOX_ATTEMPTS, OUTBOX_STALE_RUNNING_INTERVAL } from './outboxIssues.js';

type PrOpenJobRow = {
  id: string;
  provider: string;
  integration_id: string;
  project_id: string;
  task_id: string;
  run_id: string | null;
  repository: string;
  head_branch: string;
  head_sha: string;
  base_branch: string;
  title: string;
  body: string;
  status: PrOpenJobStatus;
  attempts: number;
  next_attempt_at: Date;
  last_error: string | null;
  external_pr_number: number | null;
  external_pr_url: string | null;
  created_at: Date;
  updated_at: Date;
};

export interface PrOpenJobInput {
  provider: string;
  integrationId: string;
  projectId: string;
  taskId: string;
  runId?: string | null;
  repository: string;
  headBranch: string;
  headSha: string;
  baseBranch: string;
  title: string;
  body: string;
}

function rowToJob(row: PrOpenJobRow): PrOpenJob {
  return {
    id: row.id,
    provider: row.provider,
    integrationId: row.integration_id,
    projectId: row.project_id,
    taskId: row.task_id,
    runId: row.run_id,
    repository: row.repository,
    headBranch: row.head_branch,
    headSha: row.head_sha,
    baseBranch: row.base_branch,
    title: row.title,
    body: row.body,
    status: row.status,
    attempts: row.attempts,
    nextAttemptAt: row.next_attempt_at,
    lastError: row.last_error,
    externalPrNumber: row.external_pr_number,
    externalPrUrl: row.external_pr_url,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function enqueuePrOpenJob(
  db: Db,
  input: PrOpenJobInput
): Promise<PrOpenJob> {
  const inserted = await db.query<PrOpenJobRow>(
    `INSERT INTO pr_open_jobs
       (provider, integration_id, project_id, task_id, run_id, repository,
        head_branch, head_sha, base_branch, title, body)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     ON CONFLICT (integration_id, head_branch) DO NOTHING
     RETURNING *`,
    [
      input.provider,
      input.integrationId,
      input.projectId,
      input.taskId,
      input.runId ?? null,
      input.repository,
      input.headBranch,
      input.headSha,
      input.baseBranch,
      input.title,
      input.body,
    ]
  );

  const insertedRow = inserted.rows[0];
  const row = insertedRow ?? (await db.query<PrOpenJobRow>(
    `SELECT *
     FROM pr_open_jobs
     WHERE integration_id = $1 AND head_branch = $2`,
    [input.integrationId, input.headBranch]
  )).rows[0];
  if (!row) {
    throw new Error(`Failed to enqueue pr open job for integration '${input.integrationId}'`);
  }

  const job = rowToJob(row);
  if (insertedRow) {
    await appendEvent(db, {
      type: 'pr.open_queued',
      projectId: input.projectId,
      taskId: input.taskId,
      runId: input.runId ?? undefined,
      actor: 'system',
      payload: {
        provider: input.provider,
        integrationId: input.integrationId,
        jobId: job.id,
        repository: input.repository,
        headBranch: input.headBranch,
      },
    });
  }
  return job;
}

export async function claimPrOpenJobs(
  db: Db,
  integrationId: string,
  limit = 10
): Promise<PrOpenJob[]> {
  const res = await db.query<PrOpenJobRow>(
    `WITH selected AS (
       SELECT id
       FROM pr_open_jobs
       WHERE integration_id = $1
         AND attempts < ${MAX_OUTBOX_ATTEMPTS}
         AND (
           (status in ('pending', 'failed') AND next_attempt_at <= now())
           OR (status = 'running' AND updated_at < now() - interval '${OUTBOX_STALE_RUNNING_INTERVAL}')
         )
       ORDER BY created_at
       FOR UPDATE SKIP LOCKED
       LIMIT $2
     )
     UPDATE pr_open_jobs j
     SET status = 'running',
         attempts = attempts + 1,
         updated_at = now()
     FROM selected
     WHERE j.id = selected.id
     RETURNING j.*`,
    [integrationId, limit]
  );
  return res.rows.map(rowToJob);
}

export async function markPrOpenJobSucceeded(
  db: Db,
  jobId: string,
  result: { number: number; url: string }
): Promise<void> {
  await db.query(
    `UPDATE pr_open_jobs
     SET status = 'succeeded',
         last_error = NULL,
         external_pr_number = $2,
         external_pr_url = $3,
         updated_at = now()
     WHERE id = $1`,
    [jobId, result.number, result.url]
  );
}

export async function markPrOpenJobFailed(
  db: Db,
  jobId: string,
  error: string
): Promise<void> {
  await db.query(
    `UPDATE pr_open_jobs
     SET status = 'failed',
         last_error = $2,
         next_attempt_at = now() + interval '5 minutes',
         updated_at = now()
     WHERE id = $1`,
    [jobId, error]
  );
}
