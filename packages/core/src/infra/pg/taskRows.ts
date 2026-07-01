import type pg from 'pg';
import type { Db, Task } from '../../types.js';
import type { WorkflowConfig } from '../../config.js';
import {
  taskMetadataFilterErrors,
  type TaskMetadataFilter,
} from '../../domain/taskMetadata.js';
import { ValidationError } from '../../errors.js';

export type TaskRow = {
  id: string;
  project_id: string;
  key: string;
  title: string;
  description: string;
  state: string;
  metadata: unknown;
  external_provider: string | null;
  external_id: string | null;
  external_deleted_at: Date | null;
  claimed_by: string | null;
  lease_expires_at: Date | null;
  created_at: Date;
  updated_at: Date;
};

export interface ExternalTaskScope {
  projectId?: string;
  projectIdOrSlug?: string;
}

export interface TaskRowListFilter {
  state?: string;
  claimedBy?: string;
  externalProvider?: string;
  projectId?: string | null;
  includeDeleted?: boolean;
}

export interface InsertTaskRowInput {
  projectId: string;
  key: string;
  title: string;
  description: string;
  state: string;
  externalProvider: string | null;
  externalId: string | null;
  metadata: Record<string, unknown>;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

export function rowToTask(row: TaskRow): Task {
  return {
    id: row.id,
    projectId: row.project_id,
    key: row.key,
    title: row.title,
    description: row.description,
    state: row.state,
    metadata: asRecord(row.metadata) ?? {},
    externalProvider: row.external_provider,
    externalId: row.external_id,
    externalDeletedAt: row.external_deleted_at,
    claimedBy: row.claimed_by,
    leaseExpiresAt: row.lease_expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function queryProjectTaskRows(
  db: Db,
  lookup: { projectId: string; taskKey: string },
  suffix = '',
): Promise<TaskRow[]> {
  const res = await db.query<TaskRow>(
    `SELECT * FROM tasks WHERE project_id = $1 AND key = $2 ${suffix}`,
    [lookup.projectId, lookup.taskKey],
  );
  return res.rows;
}

export async function queryProjectTaskRow(
  db: Db,
  lookup: { projectId: string; taskKey: string },
  suffix = '',
): Promise<TaskRow | null> {
  const rows = await queryProjectTaskRows(db, lookup, suffix);
  return rows[0] ?? null;
}

export async function allocateProjectTaskKey(tx: pg.PoolClient, projectId: string): Promise<string> {
  const res = await tx.query<{ next_task_seq: number }>(
    `UPDATE project_workflow SET next_task_seq = next_task_seq + 1, updated_at = now()
     WHERE project_id = $1 RETURNING next_task_seq`,
    [projectId],
  );
  return String(res.rows[0]!.next_task_seq);
}

export async function queryProjectWorkflowConfig(
  db: Db,
  projectId: string,
): Promise<WorkflowConfig | null> {
  const res = await db.query<{ config: WorkflowConfig }>(
    'SELECT config FROM project_workflow WHERE project_id = $1',
    [projectId],
  );
  return res.rows[0]?.config ?? null;
}

export async function insertTaskRow(
  tx: pg.PoolClient,
  input: InsertTaskRowInput,
): Promise<TaskRow> {
  return (await insertTaskRowWithConflict(tx, input, false))!;
}

export async function insertTaskRowIfAbsent(
  tx: pg.PoolClient,
  input: InsertTaskRowInput,
): Promise<TaskRow | null> {
  return insertTaskRowWithConflict(tx, input, true);
}

async function insertTaskRowWithConflict(
  tx: pg.PoolClient,
  input: InsertTaskRowInput,
  ignoreConflict: boolean,
): Promise<TaskRow | null> {
  const conflictClause = ignoreConflict ? '\n     ON CONFLICT DO NOTHING' : '';
  const taskRes = await tx.query<TaskRow>(
    `INSERT INTO tasks (project_id, key, title, description, state, external_provider, external_id, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)${conflictClause}
     RETURNING *`,
    [
      input.projectId,
      input.key,
      input.title,
      input.description,
      input.state,
      input.externalProvider,
      input.externalId,
      JSON.stringify(input.metadata),
    ],
  );
  return taskRes.rows[0] ?? null;
}

export async function updateTaskMetadataRow(
  db: Db,
  lookup: { projectId: string; taskKey: string },
  metadata: Record<string, unknown>,
): Promise<TaskRow> {
  const res = await db.query<TaskRow>(
    `UPDATE tasks
     SET metadata = $1, updated_at = now()
     WHERE project_id = $2 AND key = $3
     RETURNING *`,
    [JSON.stringify(metadata), lookup.projectId, lookup.taskKey],
  );
  return res.rows[0]!;
}

export function externalTaskScopeClause(
  params: unknown[],
  scope?: ExternalTaskScope,
  tableAlias = 'tasks',
): string {
  const prefix = tableAlias ? `${tableAlias}.` : '';
  if (scope?.projectId) {
    params.push(scope.projectId);
    return ` AND ${prefix}project_id = $${params.length}`;
  }
  if (scope?.projectIdOrSlug) {
    params.push(scope.projectIdOrSlug);
    return ` AND EXISTS (
      SELECT 1 FROM projects p
      WHERE p.id = ${prefix}project_id
        AND (p.id::text = $${params.length} OR p.slug = $${params.length})
    )`;
  }
  return '';
}

export async function queryTaskRowByExternal(
  db: Db,
  provider: string,
  externalId: string,
  scope?: ExternalTaskScope,
): Promise<TaskRow | null> {
  const params: unknown[] = [provider, externalId];
  const scopeClause = externalTaskScopeClause(params, scope);
  const res = await db.query<TaskRow>(
    `SELECT *
     FROM tasks
     WHERE external_provider = $1
       AND external_id = $2
       ${scopeClause}
     ORDER BY updated_at DESC
     LIMIT 1`,
    params,
  );
  return res.rows[0] ?? null;
}

export async function queryTaskRowsByFilter(
  db: Db,
  filter: TaskRowListFilter,
): Promise<TaskRow[]> {
  const conditions: string[] = [];
  const params: unknown[] = [];
  let idx = 1;

  if (filter.state !== undefined) {
    conditions.push(`state = $${idx++}`);
    params.push(filter.state);
  }
  if (filter.claimedBy !== undefined) {
    conditions.push(`claimed_by = $${idx++}`);
    params.push(filter.claimedBy);
  }
  if (filter.externalProvider !== undefined) {
    conditions.push(`external_provider = $${idx++}`);
    params.push(filter.externalProvider);
  }
  if (filter.projectId) {
    conditions.push(`project_id = $${idx++}`);
    params.push(filter.projectId);
  }
  if (filter.includeDeleted !== true) {
    conditions.push('external_deleted_at IS NULL');
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const res = await db.query<TaskRow>(
    `SELECT *
     FROM tasks
     ${where}
     ORDER BY created_at`,
    params,
  );
  return res.rows;
}

export async function queryCheckedChecklistItems(
  db: Db,
  taskId: string,
): Promise<Set<string>> {
  const res = await db.query<{ item: string }>(
    `SELECT DISTINCT payload->>'item' AS item
     FROM events
     WHERE task_id = $1
       AND type = 'checklist.item_checked'
       AND payload->>'item' IS NOT NULL`,
    [taskId],
  );
  return new Set(res.rows.map(row => row.item));
}

function taskMetadataFilterClause(filter: TaskMetadataFilter | undefined): string {
  if (!filter) return '';
  const errors = taskMetadataFilterErrors(filter);
  if (errors.length > 0) {
    throw new ValidationError('Invalid task metadata filter', errors);
  }
  if (filter.automation?.autoImplement === true) {
    return " AND metadata @> '{\"automation\":{\"autoImplement\":true}}'::jsonb";
  }
  return '';
}

export async function queryClaimableTaskRow(
  tx: pg.PoolClient,
  input: {
    projectId: string;
    state: string;
    metadataFilter?: TaskMetadataFilter;
  },
): Promise<TaskRow | null> {
  const metadataClause = taskMetadataFilterClause(input.metadataFilter);
  const selected = await tx.query<TaskRow>(
    `SELECT * FROM tasks
     WHERE project_id = $1 AND state = $2
       AND external_deleted_at IS NULL
       AND (claimed_by IS NULL OR lease_expires_at < now())
       ${metadataClause}
     ORDER BY created_at
     FOR UPDATE SKIP LOCKED
     LIMIT 1`,
    [input.projectId, input.state],
  );
  return selected.rows[0] ?? null;
}

export async function moveTaskRowToState(
  db: Db,
  taskId: string,
  state: string,
): Promise<TaskRow> {
  const updated = await db.query<TaskRow>(
    `UPDATE tasks SET state = $1, updated_at = now() WHERE id = $2 RETURNING *`,
    [state, taskId],
  );
  return updated.rows[0]!;
}

export async function claimTaskRow(
  tx: pg.PoolClient,
  input: {
    taskId: string;
    state: string | null;
    worker: string;
    ttlSeconds: number;
    requireNotDeleted?: boolean;
  },
): Promise<TaskRow> {
  const externalDeletedClause = input.requireNotDeleted === false ? '' : '\n       AND external_deleted_at IS NULL';
  const updated = await tx.query<TaskRow>(
    `UPDATE tasks
     SET state = COALESCE($1, state),
         claimed_by = $2,
         lease_expires_at = now() + ($3::int * interval '1 second'),
         updated_at = now()
     WHERE id = $4${externalDeletedClause}
     RETURNING *`,
    [input.state, input.worker, input.ttlSeconds, input.taskId],
  );
  return updated.rows[0]!;
}

export async function releaseTaskRow(
  db: Db,
  lookup: { projectId: string; taskKey: string },
  worker: string,
): Promise<TaskRow | null> {
  const res = await db.query<TaskRow>(
    `UPDATE tasks
     SET claimed_by = NULL, lease_expires_at = NULL, updated_at = now()
     WHERE project_id = $1
       AND key = $2
       AND (claimed_by = $3 OR claimed_by IS NULL)
     RETURNING *`,
    [lookup.projectId, lookup.taskKey, worker],
  );
  return res.rows[0] ?? null;
}

export async function completeTaskRow(
  tx: pg.PoolClient,
  taskId: string,
  doneState: string,
): Promise<TaskRow> {
  const updated = await tx.query<TaskRow>(
    `UPDATE tasks
     SET state = $1, claimed_by = NULL, lease_expires_at = NULL, updated_at = now()
     WHERE id = $2
     RETURNING *`,
    [doneState, taskId],
  );
  return updated.rows[0]!;
}

export async function markTaskExternalDeletedRow(
  db: Db,
  provider: string,
  externalId: string,
  scope?: ExternalTaskScope,
): Promise<TaskRow | null> {
  const params: unknown[] = [provider, externalId];
  const scopeClause = externalTaskScopeClause(params, scope);
  const updated = await db.query<TaskRow>(
    `UPDATE tasks
     SET external_deleted_at = COALESCE(external_deleted_at, now()),
         claimed_by = NULL,
         lease_expires_at = NULL,
         updated_at = now()
     WHERE external_provider = $1
       AND external_id = $2
       ${scopeClause}
     RETURNING *`,
    params,
  );
  return updated.rows[0] ?? null;
}

export async function restoreTaskExternalRow(
  db: Db,
  provider: string,
  externalId: string,
  scope?: ExternalTaskScope,
): Promise<TaskRow | null> {
  const params: unknown[] = [provider, externalId];
  const scopeClause = externalTaskScopeClause(params, scope);
  const updated = await db.query<TaskRow>(
    `UPDATE tasks
     SET external_deleted_at = NULL,
         updated_at = now()
     WHERE external_provider = $1
       AND external_id = $2
       ${scopeClause}
       AND external_deleted_at IS NOT NULL
     RETURNING *`,
    params,
  );
  return updated.rows[0] ?? null;
}
