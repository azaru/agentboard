import type { Db } from '../../../types.js';
import {
  AgentJobPayloadSchema,
  AgentJobResultSchema,
  AgentJobStatusSchema,
  type AgentJob as ContractAgentJob,
  type AgentJobLease,
  type AgentJobPayload,
  type AgentJobResult,
} from '@agentboard/contracts';
import { assertPositiveLimit, json, one, oneOrNull, parseJson } from './common.js';

export type AgentJobStage = 'business_refinement' | 'technical_resolution' | 'implementation';
export type AgentJobStatus = ContractAgentJob['status'];

export interface AgentJobRow {
  id: string;
  project_id: string;
  collaborative_edit_session_id: string | null;
  execution_session_id: string | null;
  stage: AgentJobStage;
  capability: string;
  payload: unknown;
  result: unknown | null;
  status: AgentJobStatus;
  attempts: number;
  max_attempts: number;
  available_at: Date;
  lease_owner: string | null;
  lease_expires_at: Date | null;
  fence_token: string | null;
  last_error: string | null;
  completed_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

/** Durable job DTO: leases are deliberately not part of this type. */
export type AgentJob = ContractAgentJob;

export interface AgentJobClaim {
  job: AgentJob;
  lease: AgentJobLease;
}

export interface EnqueueAgentJobInput {
  projectId: string;
  collaborativeEditSessionId?: string;
  executionSessionId?: string;
  stage: AgentJobStage;
  id?: string;
  idempotencyKey: string;
  maxAttempts?: number;
  availableAt?: Date;
}

export interface ClaimAgentJobsInput {
  projectId: string;
  ownerId: string;
  capabilities?: readonly string[];
  limit: number;
  leaseSeconds: number;
  maxAttempts?: number;
}

function jobPayload(input: EnqueueAgentJobInput): AgentJobPayload {
  const collaborative = input.stage !== 'implementation';
  const collaborativeId = input.collaborativeEditSessionId;
  const executionId = input.executionSessionId;
  if (collaborative
    ? collaborativeId === undefined || executionId !== undefined
    : executionId === undefined || collaborativeId !== undefined) {
    throw new Error('Agent jobs require exactly one subject matching their stage');
  }
  return parseJson(
    AgentJobPayloadSchema,
    collaborative
      ? { primitive: 'collaborative_edit', sessionId: collaborativeId, stage: input.stage }
      : { primitive: 'execution', sessionId: executionId, stage: input.stage },
    'agent job payload',
  );
}

function toAgentJob(row: AgentJobRow): AgentJob {
  const status = parseJson(AgentJobStatusSchema, row.status, 'agent job status');
  const payload = parseJson(AgentJobPayloadSchema, row.payload, 'agent job payload');
  const result = row.result === null
    ? null
    : parseJson(AgentJobResultSchema, row.result, 'agent job result');
  return {
    id: row.id,
    projectId: row.project_id,
    status,
    payload,
    result,
    attempts: Number(row.attempts),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function toLease(row: AgentJobRow): AgentJobLease {
  if (!row.lease_owner || !row.lease_expires_at || !row.fence_token) {
    throw new Error(`Agent job '${row.id}' has no complete lease`);
  }
  return {
    ownerId: row.lease_owner,
    fencingToken: row.fence_token,
    expiresAt: row.lease_expires_at.toISOString(),
  };
}

export function rowToAgentJob(row: AgentJobRow): AgentJob {
  return toAgentJob(row);
}

export async function enqueueAgentJob(
  db: Db,
  input: EnqueueAgentJobInput,
): Promise<AgentJob> {
  return (await enqueueAgentJobWithOutcome(db, input)).job;
}

export type EnqueueAgentJobOutcome =
  | { kind: 'enqueued'; job: AgentJob }
  | { kind: 'already_enqueued'; job: AgentJob };

/** Idempotent enqueue with an explicit outcome for application ports. */
export async function enqueueAgentJobWithOutcome(
  db: Db,
  input: EnqueueAgentJobInput,
): Promise<EnqueueAgentJobOutcome> {
  const maxAttempts = input.maxAttempts ?? 10;
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new Error('maxAttempts must be a positive integer');
  }
  const payload = jobPayload(input);
  const capability = input.stage === 'implementation' ? 'execution' : 'collaborative_edit';
  const inserted = await db.query<AgentJobRow>(
    `INSERT INTO agent_jobs
       (id, project_id, collaborative_edit_session_id, execution_session_id,
        stage, capability, payload, max_attempts, idempotency_key, available_at)
     VALUES (COALESCE($1, gen_random_uuid()), $2, $3, $4, $5, $6, $7, $8, $9, COALESCE($10, now()))
     ON CONFLICT (project_id, idempotency_key) DO NOTHING
     RETURNING *`,
    [
      input.id ?? null,
      input.projectId,
      input.collaborativeEditSessionId ?? null,
      input.executionSessionId ?? null,
      input.stage,
      capability,
      json(payload),
      maxAttempts,
      input.idempotencyKey,
      input.availableAt ?? null,
    ],
  );
  if (inserted.rows.length > 0) {
    return { kind: 'enqueued', job: toAgentJob(inserted.rows[0]!) };
  }
  const existing = await db.query<AgentJobRow>(
    `SELECT * FROM agent_jobs WHERE project_id = $1 AND idempotency_key = $2 LIMIT 1`,
    [input.projectId, input.idempotencyKey],
  );
  return { kind: 'already_enqueued', job: toAgentJob(one(existing.rows, 'Agent job idempotency key')) };
}

export async function getAgentJob(
  db: Db,
  input: { projectId: string; jobId: string },
): Promise<AgentJob | null> {
  const result = await db.query<AgentJobRow>(
    `SELECT * FROM agent_jobs WHERE project_id = $1 AND id = $2 LIMIT 1`,
    [input.projectId, input.jobId],
  );
  const row = oneOrNull(result.rows);
  return row ? toAgentJob(row) : null;
}

export async function claimAgentJobs(
  db: Db,
  input: ClaimAgentJobsInput,
): Promise<AgentJobClaim[]> {
  assertPositiveLimit(input.limit, 'limit');
  if (!Number.isInteger(input.leaseSeconds) || input.leaseSeconds < 1) {
    throw new Error('leaseSeconds must be a positive integer');
  }
  const maxAttempts = input.maxAttempts ?? 10;
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new Error('maxAttempts must be a positive integer');
  }
  if (input.capabilities !== undefined && input.capabilities.length === 0) {
    throw new Error('capabilities must contain at least one capability when supplied');
  }
  const capabilities = input.capabilities === undefined ? null : [...input.capabilities];
  const result = await db.query<AgentJobRow>(
    `WITH candidates AS (
       SELECT id
       FROM agent_jobs
       WHERE project_id = $1
         AND ($2::text[] IS NULL OR capability = ANY($2::text[]))
         AND attempts < LEAST(max_attempts, $3)
         AND (
           (status IN ('queued', 'failed') AND available_at <= now())
           OR (status = 'running' AND lease_expires_at <= now())
         )
       ORDER BY created_at, id
       FOR UPDATE SKIP LOCKED
       LIMIT $6
     )
     UPDATE agent_jobs j
     SET status = 'running',
         attempts = attempts + 1,
         lease_owner = $4,
         lease_expires_at = now() + ($5::int * interval '1 second'),
         fence_token = gen_random_uuid(),
         last_error = NULL,
         completed_at = NULL,
         updated_at = now()
     FROM candidates
     WHERE j.id = candidates.id
     RETURNING j.*`,
    [input.projectId, capabilities, maxAttempts, input.ownerId, input.leaseSeconds, input.limit],
  );
  return result.rows.map(row => ({ job: toAgentJob(row), lease: toLease(row) }));
}

export async function heartbeatAgentJob(
  db: Db,
  input: {
    projectId: string;
    jobId: string;
    lease: AgentJobLease;
    extendBySeconds: number;
  },
): Promise<AgentJobLease | null> {
  if (!Number.isInteger(input.extendBySeconds) || input.extendBySeconds < 1) {
    throw new Error('extendBySeconds must be a positive integer');
  }
  const updated = await db.query<AgentJobRow>(
    `UPDATE agent_jobs
     SET lease_expires_at = now() + ($1::int * interval '1 second'), updated_at = now()
     WHERE project_id = $2 AND id = $3
       AND status = 'running' AND lease_owner = $4 AND fence_token = $5
       AND lease_expires_at > now()
     RETURNING *`,
    [input.extendBySeconds, input.projectId, input.jobId, input.lease.ownerId, input.lease.fencingToken],
  );
  const row = oneOrNull(updated.rows);
  return row ? toLease(row) : null;
}

export async function markAgentJobSucceeded(
  db: Db,
  input: {
    projectId: string;
    jobId: string;
    lease: AgentJobLease;
    result: AgentJobResult;
  },
): Promise<AgentJob | null> {
  const result = parseJson(AgentJobResultSchema, input.result, 'agent job result');
  const updated = await db.query<AgentJobRow>(
    `UPDATE agent_jobs
     SET status = 'succeeded',
         result = $1,
         lease_owner = NULL,
         lease_expires_at = NULL,
         fence_token = NULL,
         completed_at = now(),
         updated_at = now()
     WHERE project_id = $2 AND id = $3
       AND status = 'running' AND lease_owner = $4 AND fence_token = $5
       AND lease_expires_at > now()
     RETURNING *`,
    [json(result), input.projectId, input.jobId, input.lease.ownerId, input.lease.fencingToken],
  );
  const row = oneOrNull(updated.rows);
  return row ? toAgentJob(row) : null;
}

export async function markAgentJobFailed(
  db: Db,
  input: {
    projectId: string;
    jobId: string;
    lease: AgentJobLease;
    error: string;
    retryable: boolean;
    retryDelay?: string;
  },
): Promise<AgentJob | null> {
  const updated = await db.query<AgentJobRow>(
    `UPDATE agent_jobs
     SET status = CASE WHEN $2 THEN 'failed' ELSE 'cancelled' END,
         last_error = $1,
         available_at = CASE WHEN $2 THEN now() + $3::interval ELSE available_at END,
         lease_owner = NULL,
         lease_expires_at = NULL,
         fence_token = NULL,
         completed_at = CASE WHEN $2 THEN NULL ELSE now() END,
         updated_at = now()
     WHERE project_id = $4 AND id = $5
       AND status = 'running' AND lease_owner = $6 AND fence_token = $7
       AND lease_expires_at > now()
     RETURNING *`,
    [
      input.error,
      input.retryable,
      input.retryDelay ?? '5 minutes',
      input.projectId,
      input.jobId,
      input.lease.ownerId,
      input.lease.fencingToken,
    ],
  );
  const row = oneOrNull(updated.rows);
  return row ? toAgentJob(row) : null;
}
