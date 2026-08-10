import type { Db } from '../../../types.js';
import { one, oneOrNull } from './common.js';

export const EXECUTION_SESSION_STATUSES = [
  'queued',
  'running',
  'verifying',
  'completed',
  'failed',
] as const;
export type ExecutionSessionStatus = (typeof EXECUTION_SESSION_STATUSES)[number];

export interface ExecutionSessionRow {
  id: string;
  project_id: string;
  jira_work_item_id: string;
  stage: 'implementation';
  status: ExecutionSessionStatus;
  base_jira_revision: string;
  base_jira_hash: string;
  current_jira_revision: string;
  current_jira_hash: string;
  start_idempotency_key: string;
  created_by: string;
  version: number | string;
  created_at: Date;
  updated_at: Date;
}

export interface ExecutionSession {
  id: string;
  projectId: string;
  jiraWorkItemId: string;
  stage: 'implementation';
  status: ExecutionSessionStatus;
  baseJiraRevision: string;
  baseJiraHash: string;
  currentJiraRevision: string;
  currentJiraHash: string;
  startIdempotencyKey: string;
  createdBy: string;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateExecutionSessionInput {
  projectId: string;
  jiraWorkItemId: string;
  stage: 'implementation';
  baseJiraRevision: string;
  baseJiraHash: string;
  createdBy: string;
  startIdempotencyKey: string;
}

export function rowToExecutionSession(row: ExecutionSessionRow): ExecutionSession {
  return {
    id: row.id,
    projectId: row.project_id,
    jiraWorkItemId: row.jira_work_item_id,
    stage: 'implementation',
    status: row.status,
    baseJiraRevision: row.base_jira_revision,
    baseJiraHash: row.base_jira_hash,
    currentJiraRevision: row.current_jira_revision,
    currentJiraHash: row.current_jira_hash,
    startIdempotencyKey: row.start_idempotency_key,
    createdBy: row.created_by,
    version: Number(row.version),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function createExecutionSession(
  db: Db,
  input: CreateExecutionSessionInput,
): Promise<ExecutionSession> {
  const result = await db.query<ExecutionSessionRow>(
    `INSERT INTO execution_sessions
     (project_id, jira_work_item_id, stage, status,
        base_jira_revision, base_jira_hash, current_jira_revision, current_jira_hash,
        start_idempotency_key, created_by)
     VALUES ($1, $2, $3, 'queued', $4, $5, $4, $5, $6, $7)
     ON CONFLICT (project_id, jira_work_item_id, start_idempotency_key) DO UPDATE
       SET updated_at = execution_sessions.updated_at
     RETURNING *`,
    [
      input.projectId,
      input.jiraWorkItemId,
      input.stage,
      input.baseJiraRevision,
      input.baseJiraHash,
      input.startIdempotencyKey,
      input.createdBy,
    ],
  );
  return rowToExecutionSession(one(result.rows, 'Execution session'));
}

export async function getExecutionSession(
  db: Db,
  input: { projectId: string; sessionId: string },
): Promise<ExecutionSession | null> {
  const result = await db.query<ExecutionSessionRow>(
    `SELECT * FROM execution_sessions
     WHERE project_id = $1 AND id = $2
     LIMIT 1`,
    [input.projectId, input.sessionId],
  );
  const row = oneOrNull(result.rows);
  return row ? rowToExecutionSession(row) : null;
}

export async function findExecutionSessionByStartIdempotencyKey(
  db: Db,
  input: { projectId: string; jiraWorkItemId: string; idempotencyKey: string },
): Promise<ExecutionSession | null> {
  const result = await db.query<ExecutionSessionRow>(
    `SELECT * FROM execution_sessions
     WHERE project_id = $1 AND jira_work_item_id = $2
       AND start_idempotency_key = $3
     LIMIT 1`,
    [input.projectId, input.jiraWorkItemId, input.idempotencyKey],
  );
  const row = oneOrNull(result.rows);
  return row ? rowToExecutionSession(row) : null;
}

export async function transitionExecutionSession(
  db: Db,
  input: {
    projectId: string;
    sessionId: string;
    toStatus: ExecutionSessionStatus;
    expectedStatus?: ExecutionSessionStatus;
  },
): Promise<ExecutionSession | null> {
  const params: unknown[] = [input.toStatus, input.projectId, input.sessionId];
  const expected = input.expectedStatus === undefined
    ? ''
    : ` AND status = $${params.push(input.expectedStatus)}`;
  const result = await db.query<ExecutionSessionRow>(
    `UPDATE execution_sessions
     SET status = $1, version = version + 1, updated_at = now()
     WHERE project_id = $2 AND id = $3${expected}
     RETURNING *`,
    params,
  );
  const row = oneOrNull(result.rows);
  return row ? rowToExecutionSession(row) : null;
}

export async function completeExecutionSession(
  db: Db,
  input: {
    projectId: string;
    sessionId: string;
    currentJiraRevision: string;
    currentJiraHash: string;
  },
): Promise<ExecutionSession | null> {
  const result = await db.query<ExecutionSessionRow>(
    `UPDATE execution_sessions
     SET status = 'completed',
         base_jira_revision = $1,
         base_jira_hash = $2,
         current_jira_revision = $1,
         current_jira_hash = $2,
         version = version + 1,
         updated_at = now()
     WHERE project_id = $3 AND id = $4 AND status = 'verifying'
     RETURNING *`,
    [input.currentJiraRevision, input.currentJiraHash, input.projectId, input.sessionId],
  );
  const row = oneOrNull(result.rows);
  return row ? rowToExecutionSession(row) : null;
}

export async function failExecutionSession(
  db: Db,
  input: { projectId: string; sessionId: string },
): Promise<ExecutionSession | null> {
  const result = await db.query<ExecutionSessionRow>(
    `UPDATE execution_sessions
     SET status = 'failed', version = version + 1, updated_at = now()
     WHERE project_id = $1 AND id = $2 AND status <> 'completed'
     RETURNING *`,
    [input.projectId, input.sessionId],
  );
  const row = oneOrNull(result.rows);
  return row ? rowToExecutionSession(row) : null;
}
