import type { QueryResultRow } from 'pg';
import type { Db } from './types.js';
import { MAX_OUTBOX_ATTEMPTS, OUTBOX_STALE_RUNNING_INTERVAL } from './outboxIssues.js';

const DEFAULT_RETRY_DELAY = '5 minutes';

export type RetryableJobTable =
  | 'comment_mirror_jobs'
  | 'documentation_publish_jobs'
  | 'memory_embedding_jobs'
  | 'pr_open_jobs'
  | 'work_item_transition_jobs';

export interface ClaimRetryableJobsInput {
  table: RetryableJobTable;
  whereSql: string;
  params: unknown[];
  limit: number;
  fromSql?: string;
  joinWhereSql?: string;
  returningSql?: string;
}

export interface EnqueueRetryableJobInput {
  table: RetryableJobTable;
  columns: string[];
  values: unknown[];
  returningSql?: string;
  onConflictDoNothing?: boolean;
  conflictColumns?: string[];
  selectExistingSql?: string;
  selectExistingParams?: unknown[];
}

type EnqueueRetryableJobResult<T extends QueryResultRow> = {
  row: T;
  inserted: boolean;
};

export async function enqueueRetryableJob<T extends QueryResultRow>(
  db: Db,
  input: EnqueueRetryableJobInput & { includeInsertMetadata: true }
): Promise<EnqueueRetryableJobResult<T>>;
export async function enqueueRetryableJob<T extends QueryResultRow>(
  db: Db,
  input: EnqueueRetryableJobInput & { includeInsertMetadata?: false | undefined }
): Promise<T>;
export async function enqueueRetryableJob<T extends QueryResultRow>(
  db: Db,
  input: EnqueueRetryableJobInput & { includeInsertMetadata?: boolean }
): Promise<T | EnqueueRetryableJobResult<T>> {
  if (input.columns.length === 0) {
    throw new Error('retryable job enqueue requires at least one column');
  }
  if (input.columns.length !== input.values.length) {
    throw new Error('retryable job enqueue columns and values length mismatch');
  }
  for (const column of input.columns) {
    assertIdentifier(column, 'retryable job column');
  }
  for (const column of input.conflictColumns ?? []) {
    assertIdentifier(column, 'retryable job conflict column');
  }
  const placeholders = input.columns.map((_, index) => `$${index + 1}`).join(', ');
  const returningSql = input.returningSql ?? '*';
  const conflictTarget = input.conflictColumns?.length
    ? ` (${input.conflictColumns.join(', ')})`
    : '';
  const onConflictSql = input.onConflictDoNothing
    ? `\n     ON CONFLICT${conflictTarget} DO NOTHING`
    : '';
  const res = await db.query<T>(
    `INSERT INTO ${input.table} (${input.columns.join(', ')})
     VALUES (${placeholders})${onConflictSql}
     RETURNING ${returningSql}`,
    input.values
  );
  const insertedRow = res.rows[0];
  const row = insertedRow ?? (
    input.selectExistingSql
      ? (await db.query<T>(input.selectExistingSql, input.selectExistingParams ?? [])).rows[0]
      : undefined
  );
  if (!row) {
    throw new Error(`Failed to enqueue retryable job in ${input.table}`);
  }
  if (input.includeInsertMetadata) {
    return {
      row,
      inserted: insertedRow != null,
    };
  }
  return row;
}

function assertIdentifier(identifier: string, label: string): void {
  if (!/^[a-z_][a-z0-9_]*$/.test(identifier)) {
    throw new Error(`Invalid ${label} '${identifier}'`);
  }
}

export async function claimRetryableJobs<T extends QueryResultRow>(
  db: Db,
  input: ClaimRetryableJobsInput
): Promise<T[]> {
  const maxAttemptsParam = input.params.length + 1;
  const staleIntervalParam = input.params.length + 2;
  const limitParam = input.params.length + 3;
  const fromSql = input.fromSql ? `, ${input.fromSql}` : '';
  const joinWhereSql = input.joinWhereSql ? `\n       ${input.joinWhereSql}` : '';
  const returningSql = input.returningSql ?? 'j.*';

  const res = await db.query<T>(
    `WITH selected AS (
       SELECT id
       FROM ${input.table}
       WHERE ${input.whereSql}
         AND attempts < $${maxAttemptsParam}
         AND (
           (status in ('pending', 'failed') AND next_attempt_at <= now())
           OR (status = 'running' AND updated_at < now() - $${staleIntervalParam}::interval)
         )
       ORDER BY created_at
       FOR UPDATE SKIP LOCKED
       LIMIT $${limitParam}
     )
     UPDATE ${input.table} j
     SET status = 'running',
         attempts = attempts + 1,
         updated_at = now()
     FROM selected${fromSql}
     WHERE j.id = selected.id${joinWhereSql}
     RETURNING ${returningSql}`,
    [...input.params, MAX_OUTBOX_ATTEMPTS, OUTBOX_STALE_RUNNING_INTERVAL, input.limit]
  );

  return res.rows;
}

export async function markRetryableJobSucceeded(
  db: Db,
  input: {
    table: RetryableJobTable;
    jobId: string;
    extraSetSql?: string;
    params?: unknown[];
  }
): Promise<void> {
  const extraSetSql = input.extraSetSql ? `,\n         ${input.extraSetSql}` : '';
  await db.query(
    `UPDATE ${input.table}
     SET status = 'succeeded',
         last_error = NULL${extraSetSql},
         updated_at = now()
     WHERE id = $1`,
    [input.jobId, ...(input.params ?? [])]
  );
}

export async function markRetryableJobFailed(
  db: Db,
  table: RetryableJobTable,
  jobId: string,
  error: string,
  retryDelay = DEFAULT_RETRY_DELAY
): Promise<void> {
  await db.query(
    `UPDATE ${table}
     SET status = 'failed',
         last_error = $2,
         next_attempt_at = now() + $3::interval,
         updated_at = now()
     WHERE id = $1`,
    [jobId, error, retryDelay]
  );
}
