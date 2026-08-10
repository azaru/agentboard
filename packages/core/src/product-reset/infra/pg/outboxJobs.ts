import type { Db } from '../../../types.js';
import {
  JsonObjectSchema,
  JiraIssueIdentitySchema,
  JiraIssuePatchSchema,
  type JsonValue,
} from '@agentboard/contracts';
import { z } from 'zod';
import { assertPositiveLimit, json, one, oneOrNull, parseJson } from './common.js';

const JiraWorkspaceLinkPayloadSchema = z.object({
  jiraIssue: JiraIssueIdentitySchema,
  workspaceUrl: z.string().url(),
}).strict();
const JiraIssueUpdatePayloadSchema = z.object({
  jiraIssue: JiraIssueIdentitySchema,
  patch: JiraIssuePatchSchema,
}).strict();

export type OutboxJobStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'dead_letter';

export interface OutboxJobRow {
  id: string;
  project_id: string;
  integration_id: string | null;
  collaborative_edit_session_id: string | null;
  execution_session_id: string | null;
  kind: string;
  payload: unknown;
  result: unknown | null;
  result_jira_revision: string | null;
  result_jira_hash: string | null;
  idempotency_key: string;
  jira_base_revision: string | null;
  jira_base_hash: string | null;
  status: OutboxJobStatus;
  attempts: number;
  max_attempts: number;
  available_at: Date;
  lease_owner: string | null;
  lease_expires_at: Date | null;
  fence_token: string | null;
  last_error: string | null;
  dead_lettered_at: Date | null;
  completed_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface OutboxJob {
  id: string;
  projectId: string;
  integrationId: string | null;
  collaborativeEditSessionId: string | null;
  executionSessionId: string | null;
  kind: string;
  payload: { [key: string]: JsonValue };
  result: { [key: string]: JsonValue } | null;
  resultJiraRevision: string | null;
  resultJiraHash: string | null;
  idempotencyKey: string;
  jiraBaseRevision: string | null;
  jiraBaseHash: string | null;
  status: OutboxJobStatus;
  attempts: number;
  maxAttempts: number;
  availableAt: Date;
  leaseOwner: string | null;
  leaseExpiresAt: Date | null;
  fenceToken: string | null;
  lastError: string | null;
  deadLetteredAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface EnqueueOutboxJobInput {
  projectId: string;
  integrationId?: string | null;
  collaborativeEditSessionId?: string | null;
  executionSessionId?: string | null;
  kind: string;
  payload: Record<string, unknown>;
  idempotencyKey: string;
  jiraBaseRevision?: string | null;
  jiraBaseHash?: string | null;
  maxAttempts?: number;
  availableAt?: Date;
}

export interface ClaimOutboxJobsInput {
  projectId?: string;
  kind?: string;
  workerId: string;
  limit: number;
  leaseSeconds: number;
  maxAttempts?: number;
}

export function rowToOutboxJob(row: OutboxJobRow): OutboxJob {
  return {
    id: row.id,
    projectId: row.project_id,
    integrationId: row.integration_id,
    collaborativeEditSessionId: row.collaborative_edit_session_id,
    executionSessionId: row.execution_session_id,
    kind: row.kind,
    payload: parseJson(JsonObjectSchema, row.payload, 'outbox payload'),
    result: row.result === null ? null : parseJson(JsonObjectSchema, row.result, 'outbox result'),
    resultJiraRevision: row.result_jira_revision,
    resultJiraHash: row.result_jira_hash,
    idempotencyKey: row.idempotency_key,
    jiraBaseRevision: row.jira_base_revision,
    jiraBaseHash: row.jira_base_hash,
    status: row.status,
    attempts: Number(row.attempts),
    maxAttempts: Number(row.max_attempts),
    availableAt: row.available_at,
    leaseOwner: row.lease_owner,
    leaseExpiresAt: row.lease_expires_at,
    fenceToken: row.fence_token,
    lastError: row.last_error,
    deadLetteredAt: row.dead_lettered_at,
    completedAt: row.completed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function enqueueOutboxJob(
  db: Db,
  input: EnqueueOutboxJobInput,
): Promise<OutboxJob> {
  return (await enqueueOutboxJobWithOutcome(db, input)).job;
}

export type EnqueueOutboxJobOutcome =
  | { kind: 'enqueued'; job: OutboxJob }
  | { kind: 'already_enqueued'; job: OutboxJob };

/** Idempotent enqueue with an explicit outcome for application ports. */
export async function enqueueOutboxJobWithOutcome(
  db: Db,
  input: EnqueueOutboxJobInput,
): Promise<EnqueueOutboxJobOutcome> {
  const maxAttempts = input.maxAttempts ?? 10;
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new Error('maxAttempts must be a positive integer');
  }
  if (input.kind === 'jira_issue_update' &&
      (!input.integrationId || !input.collaborativeEditSessionId || !input.jiraBaseRevision || !input.jiraBaseHash)) {
    throw new Error('Jira update outbox jobs require integrationId, jiraBaseRevision, and jiraBaseHash');
  }
  if (input.kind === 'jira_workspace_link' &&
      (!input.integrationId || !input.collaborativeEditSessionId || input.executionSessionId)) {
    throw new Error('Jira workspace link outbox jobs require integrationId and collaborativeEditSessionId');
  }
  const payload = parseJson(JsonObjectSchema, input.payload, 'outbox payload');
  if (input.kind === 'jira_workspace_link') parseJson(JiraWorkspaceLinkPayloadSchema, payload, 'Jira workspace link payload');
  if (input.kind === 'jira_issue_update') parseJson(JiraIssueUpdatePayloadSchema, payload, 'Jira issue update payload');
  const inserted = await db.query<OutboxJobRow>(
    `INSERT INTO outbox_jobs
       (project_id, integration_id, collaborative_edit_session_id, execution_session_id,
        kind, payload, idempotency_key, jira_base_revision, jira_base_hash,
        max_attempts, available_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, COALESCE($11, now()))
     ON CONFLICT (project_id, kind, idempotency_key) DO NOTHING
     RETURNING *`,
    [
      input.projectId,
      input.integrationId ?? null,
      input.collaborativeEditSessionId ?? null,
      input.executionSessionId ?? null,
      input.kind,
      json(payload),
      input.idempotencyKey,
      input.jiraBaseRevision ?? null,
      input.jiraBaseHash ?? null,
      maxAttempts,
      input.availableAt ?? null,
    ],
  );
  if (inserted.rows.length > 0) {
    return { kind: 'enqueued', job: rowToOutboxJob(inserted.rows[0]!) };
  }
  const existing = await db.query<OutboxJobRow>(
    `SELECT * FROM outbox_jobs
      WHERE project_id = $1 AND kind = $2 AND idempotency_key = $3
      LIMIT 1`,
    [input.projectId, input.kind, input.idempotencyKey],
  );
  return { kind: 'already_enqueued', job: rowToOutboxJob(one(existing.rows, 'Outbox job idempotency key')) };
}

export async function getOutboxJob(
  db: Db,
  input: { projectId: string; jobId: string },
): Promise<OutboxJob | null> {
  const result = await db.query<OutboxJobRow>(
    `SELECT * FROM outbox_jobs WHERE project_id = $1 AND id = $2 LIMIT 1`,
    [input.projectId, input.jobId],
  );
  const row = oneOrNull(result.rows);
  return row ? rowToOutboxJob(row) : null;
}

export async function claimOutboxJobs(
  db: Db,
  input: ClaimOutboxJobsInput,
): Promise<OutboxJob[]> {
  assertPositiveLimit(input.limit, 'limit');
  if (!Number.isInteger(input.leaseSeconds) || input.leaseSeconds < 1) {
    throw new Error('leaseSeconds must be a positive integer');
  }
  const maxAttempts = input.maxAttempts ?? 10;
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new Error('maxAttempts must be a positive integer');
  }
  const params: unknown[] = [input.projectId ?? null, input.kind ?? null, maxAttempts, input.workerId, input.leaseSeconds, input.limit];
  const result = await db.query<OutboxJobRow>(
    `WITH candidates AS (
       SELECT id
       FROM outbox_jobs
       WHERE ($1::uuid IS NULL OR project_id = $1)
         AND ($2::text IS NULL OR kind = $2)
         AND attempts < LEAST(max_attempts, $3)
         AND (
           (status IN ('pending', 'failed') AND available_at <= now())
           OR (status = 'running' AND lease_expires_at <= now())
         )
       ORDER BY created_at, id
       FOR UPDATE SKIP LOCKED
       LIMIT $6
     )
     UPDATE outbox_jobs j
     SET status = 'running',
         attempts = attempts + 1,
         lease_owner = $4,
         lease_expires_at = now() + ($5::int * interval '1 second'),
         fence_token = gen_random_uuid(),
         last_error = NULL,
         completed_at = NULL,
         dead_lettered_at = NULL,
         updated_at = now()
     FROM candidates
     WHERE j.id = candidates.id
     RETURNING j.*`,
    params,
  );
  return result.rows.map(rowToOutboxJob);
}

export async function markOutboxJobSucceeded(
  db: Db,
  input: {
    projectId: string;
    jobId: string;
    workerId: string;
    fenceToken: string;
    result?: Record<string, unknown>;
    resultJiraRevision?: string;
    resultJiraHash?: string;
  },
): Promise<OutboxJob | null> {
  const result = input.result === undefined
    ? null
    : parseJson(JsonObjectSchema, input.result, 'outbox result');
  if ((input.resultJiraRevision === undefined) !== (input.resultJiraHash === undefined)) {
    throw new Error('Jira result revision and hash must be supplied together');
  }
  if (input.resultJiraRevision !== undefined &&
      (input.resultJiraRevision.trim().length === 0 || input.resultJiraHash!.trim().length === 0)) {
    throw new Error('Jira result revision and hash must not be empty');
  }
  const updated = await db.query<OutboxJobRow>(
    `UPDATE outbox_jobs
     SET status = 'succeeded',
         result = $1,
         result_jira_revision = $2,
         result_jira_hash = $3,
         last_error = NULL,
         lease_owner = NULL,
         lease_expires_at = NULL,
         fence_token = NULL,
         completed_at = now(),
         updated_at = now()
     WHERE project_id = $4 AND id = $5
       AND status = 'running' AND lease_owner = $6 AND fence_token = $7
       AND lease_expires_at > now()
       AND (kind <> 'jira_issue_update' OR ($2::text IS NOT NULL AND $3::text IS NOT NULL))
     RETURNING *`,
    [
      result === null ? null : json(result),
      input.resultJiraRevision ?? null,
      input.resultJiraHash ?? null,
      input.projectId,
      input.jobId,
      input.workerId,
      input.fenceToken,
    ],
  );
  const row = oneOrNull(updated.rows);
  return row ? rowToOutboxJob(row) : null;
}

export async function markOutboxJobFailed(
  db: Db,
  input: {
    projectId: string;
    jobId: string;
    workerId: string;
    fenceToken: string;
    error: string;
    retryDelay?: string;
    retryable?: boolean;
  },
): Promise<OutboxJob | null> {
  const updated = await db.query<OutboxJobRow>(
    `UPDATE outbox_jobs
     SET status = CASE WHEN NOT $2::boolean OR attempts >= max_attempts THEN 'dead_letter' ELSE 'failed' END,
         last_error = $1,
         available_at = CASE WHEN NOT $2::boolean OR attempts >= max_attempts THEN available_at ELSE now() + $3::interval END,
         dead_lettered_at = CASE WHEN NOT $2::boolean OR attempts >= max_attempts THEN now() ELSE NULL END,
         lease_owner = NULL,
         lease_expires_at = NULL,
         fence_token = NULL,
         completed_at = NULL,
         updated_at = now()
     WHERE project_id = $4 AND id = $5
       AND status = 'running' AND lease_owner = $6 AND fence_token = $7
       AND lease_expires_at > now()
     RETURNING *`,
    [input.error, input.retryable ?? true, input.retryDelay ?? '5 minutes', input.projectId, input.jobId, input.workerId, input.fenceToken],
  );
  const row = oneOrNull(updated.rows);
  return row ? rowToOutboxJob(row) : null;
}

export async function retryOutboxJob(
  db: Db,
  input: { projectId: string; jobId: string },
): Promise<OutboxJob | null> {
  const updated = await db.query<OutboxJobRow>(
    `UPDATE outbox_jobs
     SET status = 'pending', attempts = 0, available_at = now(),
         last_error = NULL, dead_lettered_at = NULL,
         lease_owner = NULL, lease_expires_at = NULL, fence_token = NULL,
         completed_at = NULL, updated_at = now()
     WHERE project_id = $1 AND id = $2 AND status IN ('failed', 'dead_letter')
     RETURNING *`,
    [input.projectId, input.jobId],
  );
  const row = oneOrNull(updated.rows);
  return row ? rowToOutboxJob(row) : null;
}

export async function listDeadLetterOutboxJobs(
  db: Db,
  projectId: string,
): Promise<OutboxJob[]> {
  const result = await db.query<OutboxJobRow>(
    `SELECT * FROM outbox_jobs
     WHERE project_id = $1 AND status = 'dead_letter'
     ORDER BY dead_lettered_at DESC, created_at DESC`,
    [projectId],
  );
  return result.rows.map(rowToOutboxJob);
}
