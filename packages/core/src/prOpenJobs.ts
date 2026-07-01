import type { Db, PrOpenJob, PrOpenJobStatus } from './types.js';
import { appendEvent } from './events.js';
import {
  claimRetryableJobs,
  enqueueRetryableJob,
  markRetryableJobFailed,
  markRetryableJobSucceeded,
} from './retryableJobs.js';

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
  const { row, inserted } = await enqueueRetryableJob<PrOpenJobRow>(db, {
    table: 'pr_open_jobs',
    columns: [
      'provider',
      'integration_id',
      'project_id',
      'task_id',
      'run_id',
      'repository',
      'head_branch',
      'head_sha',
      'base_branch',
      'title',
      'body',
    ],
    values: [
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
    ],
    onConflictDoNothing: true,
    conflictColumns: ['integration_id', 'head_branch'],
    selectExistingSql: `SELECT *
     FROM pr_open_jobs
     WHERE integration_id = $1 AND head_branch = $2`,
    selectExistingParams: [input.integrationId, input.headBranch],
    includeInsertMetadata: true,
  });

  const job = rowToJob(row);
  if (inserted) {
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
  const rows = await claimRetryableJobs<PrOpenJobRow>(db, {
    table: 'pr_open_jobs',
    whereSql: 'integration_id = $1',
    params: [integrationId],
    limit,
  });
  return rows.map(rowToJob);
}

export async function markPrOpenJobSucceeded(
  db: Db,
  jobId: string,
  result: { number: number; url: string }
): Promise<void> {
  await markRetryableJobSucceeded(db, {
    table: 'pr_open_jobs',
    jobId,
    extraSetSql: 'external_pr_number = $2,\n         external_pr_url = $3',
    params: [result.number, result.url],
  });
}

export async function markPrOpenJobFailed(
  db: Db,
  jobId: string,
  error: string
): Promise<void> {
  await markRetryableJobFailed(db, 'pr_open_jobs', jobId, error);
}
