import type pg from 'pg';
import type { Db, Task } from './types.js';
import type { BoardConfig } from './config.js';
import { NotFoundError, ConflictError, InvalidTransitionError, ValidationError } from './errors.js';
import { appendEvent } from './events.js';
import { allowedTransitions } from './config.js';
import { onStateEntered } from './policy.js';
import { withTransaction } from './db.js';
import { getProject } from './projects.js';

type TaskRow = {
  id: string;
  project_id: string;
  key: string;
  title: string;
  description: string;
  state: string;
  external_provider: string | null;
  external_id: string | null;
  external_deleted_at: Date | null;
  claimed_by: string | null;
  lease_expires_at: Date | null;
  created_at: Date;
  updated_at: Date;
};

function rowToTask(row: TaskRow): Task {
  return {
    id: row.id,
    projectId: row.project_id,
    key: row.key,
    title: row.title,
    description: row.description,
    state: row.state,
    externalProvider: row.external_provider,
    externalId: row.external_id,
    externalDeletedAt: row.external_deleted_at,
    claimedBy: row.claimed_by,
    leaseExpiresAt: row.lease_expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// Allocate next task key within a transaction
async function allocateKey(tx: pg.PoolClient, projectId: string, projectSlug: string): Promise<string> {
  const res = await tx.query<{ next_task_seq: number }>(
    `UPDATE project_workflow SET next_task_seq = next_task_seq + 1, updated_at = now()
     WHERE project_id = $1 RETURNING next_task_seq`,
    [projectId]
  );
  const seq = res.rows[0]!.next_task_seq;
  // prefix = project slug uppercased, alphanumerics only. The full slug keeps keys
  // unique across projects (tasks.key is globally unique); see project-scoped key
  // uniqueness in the remaining debt.
  const prefix = projectSlug.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return `${prefix}-${seq}`;
}

async function doCreateTask(
  tx: pg.PoolClient,
  project: { id: string; slug: string; config: BoardConfig },
  t: {
    title: string;
    description?: string;
    state?: string;
    externalProvider?: string;
    externalId?: string;
    actor?: string;
  }
): Promise<Task> {
  const initialState = t.state ?? project.config.initialState;
  if (!project.config.states[initialState]) {
    throw new ValidationError(
      `State '${initialState}' is not declared in project config`,
      [`State '${initialState}' is not declared in project config`]
    );
  }
  const key = await allocateKey(tx, project.id, project.slug);

  const taskRes = await tx.query<TaskRow>(
    `INSERT INTO tasks (project_id, key, title, description, state, external_provider, external_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [project.id, key, t.title, t.description ?? '', initialState,
     t.externalProvider ?? null, t.externalId ?? null]
  );
  const task = rowToTask(taskRes.rows[0]!);

  const event = await appendEvent(tx, {
    type: 'task.created',
    projectId: project.id,
    taskId: task.id,
    actor: t.actor ?? 'system',
    payload: { key, title: t.title, state: initialState },
  });

  // Trigger policy on initial state entry
  await onStateEntered(tx, task, String(event.id));

  return task;
}

export async function createTaskForProject(
  db: Db,
  projectIdOrSlug: string,
  input: {
    title: string;
    description?: string;
    state?: string;
    externalProvider?: string;
    externalId?: string;
    actor?: string;
  }
): Promise<Task> {
  const createInTransaction = async (tx: pg.PoolClient): Promise<Task> => {
    const project = await getProject(tx, projectIdOrSlug);
    if (!project) throw new NotFoundError(`Project '${projectIdOrSlug}' not found`);
    return doCreateTask(tx, { id: project.id, slug: project.slug, config: project.config }, input);
  };
  if ('totalCount' in db) {
    return withTransaction(db as pg.Pool, createInTransaction);
  }
  return createInTransaction(db as pg.PoolClient);
}

export async function getTask(db: Db, key: string): Promise<Task | null> {
  const res = await db.query<TaskRow>(
    'SELECT * FROM tasks WHERE key = $1',
    [key]
  );
  if (res.rows.length === 0) return null;
  return rowToTask(res.rows[0]!);
}

export interface ExternalTaskScope {
  projectId?: string;
  projectIdOrSlug?: string;
}

function externalTaskScopeClause(
  params: unknown[],
  scope?: ExternalTaskScope,
  tableAlias = 'tasks'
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

export async function getTaskByExternal(
  db: Db,
  provider: string,
  externalId: string,
  scope?: ExternalTaskScope
): Promise<Task | null> {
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
    params
  );
  if (res.rows.length === 0) return null;
  return rowToTask(res.rows[0]!);
}

export async function listTasks(
  db: Db,
  f: {
    state?: string;
    claimedBy?: string;
    externalProvider?: string;
    projectId?: string | null;
    includeDeleted?: boolean;
  }
): Promise<Task[]> {
  const conditions: string[] = [];
  const params: unknown[] = [];
  let idx = 1;

  if (f.state !== undefined) {
    conditions.push(`state = $${idx++}`);
    params.push(f.state);
  }
  if (f.claimedBy !== undefined) {
    conditions.push(`claimed_by = $${idx++}`);
    params.push(f.claimedBy);
  }
  if (f.externalProvider !== undefined) {
    conditions.push(`external_provider = $${idx++}`);
    params.push(f.externalProvider);
  }
  if (f.projectId) {
    conditions.push(`project_id = $${idx++}`);
    params.push(f.projectId);
  }
  if (f.includeDeleted !== true) {
    conditions.push(`external_deleted_at IS NULL`);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const res = await db.query<TaskRow>(
    `SELECT *
     FROM tasks
     ${where}
     ORDER BY created_at`,
    params
  );
  return res.rows.map(rowToTask);
}

export async function listProjectTasks(
  db: Db,
  projectIdOrSlug: string,
  filters: {
    state?: string;
    claimedBy?: string;
    externalProvider?: string;
    includeDeleted?: boolean;
  } = {}
): Promise<Task[]> {
  const project = await getProject(db, projectIdOrSlug);
  if (!project) throw new NotFoundError(`Project '${projectIdOrSlug}' not found`);
  return listTasks(db, {
    ...filters,
    projectId: project.id,
  });
}

async function projectConfig(
  tx: pg.PoolClient,
  projectId: string
): Promise<BoardConfig> {
  const res = await tx.query<{ config: BoardConfig }>(
    'SELECT config FROM project_workflow WHERE project_id = $1',
    [projectId]
  );
  if (res.rows.length === 0) throw new NotFoundError(`Project workflow not found`);
  return res.rows[0]!.config;
}

async function doMoveTask(
  tx: pg.PoolClient,
  key: string,
  to: string,
  actor: string
): Promise<Task> {
  const taskRes = await tx.query<TaskRow>(
    'SELECT * FROM tasks WHERE key = $1 FOR UPDATE',
    [key]
  );
  if (taskRes.rows.length === 0) throw new NotFoundError(`Task '${key}' not found`);
  const task = rowToTask(taskRes.rows[0]!);

  const config = await projectConfig(tx, task.projectId);

  // Validate transition
  const allowed = allowedTransitions(config, task.state);
  if (allowed !== 'any' && !allowed.includes(to)) {
    throw new InvalidTransitionError(
      `Transition from '${task.state}' to '${to}' is not allowed`
    );
  }
  if (!config.states[to]) {
    throw new InvalidTransitionError(`State '${to}' is not declared in project config`);
  }

  const from = task.state;

  const updated = await tx.query<TaskRow>(
    `UPDATE tasks SET state = $1, updated_at = now() WHERE id = $2 RETURNING *`,
    [to, task.id]
  );
  const movedTask = rowToTask(updated.rows[0]!);

  const event = await appendEvent(tx, {
    type: 'task.state_changed',
    projectId: task.projectId,
    taskId: task.id,
    actor,
    payload: { from, to },
  });

  // Trigger policy
  await onStateEntered(tx, movedTask, String(event.id));

  return movedTask;
}

export async function moveTask(
  db: Db,
  key: string,
  to: string,
  actor: string
): Promise<Task> {
  if ('totalCount' in db) {
    return withTransaction(db as pg.Pool, (tx) => doMoveTask(tx, key, to, actor));
  }
  return doMoveTask(db as pg.PoolClient, key, to, actor);
}

export async function moveProjectTask(
  db: Db,
  projectIdOrSlug: string,
  key: string,
  to: string,
  actor: string
): Promise<Task> {
  const moveInTransaction = async (tx: pg.PoolClient): Promise<Task> => {
    const project = await getProject(tx, projectIdOrSlug);
    if (!project) throw new NotFoundError(`Project '${projectIdOrSlug}' not found`);
    const task = await getTask(tx, key);
    if (!task || task.projectId !== project.id) {
      throw new NotFoundError(`Task '${key}' not found in project '${projectIdOrSlug}'`);
    }
    return doMoveTask(tx, key, to, actor);
  };
  if ('totalCount' in db) {
    return withTransaction(db as pg.Pool, moveInTransaction);
  }
  return moveInTransaction(db as pg.PoolClient);
}

export async function claimTask(
  db: Db,
  key: string,
  worker: string,
  ttlSeconds?: number
): Promise<Task> {
  const ttl = ttlSeconds ?? 3600;

  // Check task exists first (for a clear NotFoundError)
  const existsRes = await db.query<{ id: string }>(
    `SELECT id FROM tasks WHERE key = $1`,
    [key]
  );
  if (existsRes.rows.length === 0) throw new NotFoundError(`Task '${key}' not found`);

  // Atomic single-statement claim: only succeeds if unclaimed, already ours, or lease expired
  const updated = await db.query<TaskRow>(
    `UPDATE tasks
     SET claimed_by = $1, lease_expires_at = now() + ($2::int * interval '1 second'), updated_at = now()
     WHERE key = $3
       AND external_deleted_at IS NULL
       AND (claimed_by IS NULL OR claimed_by = $1 OR lease_expires_at < now())
     RETURNING *`,
    [worker, ttl, key]
  );

  if (updated.rows.length === 0) {
    // Row exists but claim condition failed — someone else holds the lease
    const cur = await db.query<{ claimed_by: string }>(
      `SELECT claimed_by FROM tasks WHERE key = $1`,
      [key]
    );
    throw new ConflictError(`Task '${key}' is already claimed by '${cur.rows[0]?.claimed_by ?? 'unknown'}'`);
  }

  const claimed = rowToTask(updated.rows[0]!);

  await appendEvent(db, {
    type: 'task.claimed',
    projectId: claimed.projectId,
    taskId: claimed.id,
    actor: worker,
    payload: { worker, ttlSeconds: ttl },
  });

  return claimed;
}

export async function claimNext(
  db: Db,
  projectId: string,
  state: string,
  worker: string,
  ttlSeconds?: number
): Promise<Task | null> {
  const ttl = ttlSeconds ?? 3600;

  const res = await db.query<TaskRow>(
    `UPDATE tasks
     SET claimed_by = $1, lease_expires_at = now() + ($2::int * interval '1 second'), updated_at = now()
     WHERE id = (
       SELECT id FROM tasks
       WHERE project_id = $3 AND state = $4
         AND external_deleted_at IS NULL
         AND (claimed_by IS NULL OR lease_expires_at < now())
       ORDER BY created_at
       FOR UPDATE SKIP LOCKED
       LIMIT 1
     )
     RETURNING *`,
    [worker, ttl, projectId, state]
  );

  if (res.rows.length === 0) return null;
  const task = rowToTask(res.rows[0]!);

  await appendEvent(db, {
    type: 'task.claimed',
    projectId: task.projectId,
    taskId: task.id,
    actor: worker,
    payload: { worker, ttlSeconds: ttl },
  });

  return task;
}

export async function claimNextProjectTask(
  db: Db,
  projectIdOrSlug: string,
  state: string,
  worker: string,
  ttlSeconds?: number
): Promise<Task | null> {
  const project = await getProject(db, projectIdOrSlug);
  if (!project) throw new NotFoundError(`Project '${projectIdOrSlug}' not found`);
  return claimNext(db, project.id, state, worker, ttlSeconds);
}

export async function releaseTask(
  db: Db,
  key: string,
  worker: string
): Promise<Task> {
  // First confirm the task exists (for a clear NotFoundError)
  const existsRes = await db.query<{ id: string }>(
    `SELECT id FROM tasks WHERE key = $1`,
    [key]
  );
  if (existsRes.rows.length === 0) throw new NotFoundError(`Task '${key}' not found`);

  const res = await db.query<TaskRow>(
    `UPDATE tasks
     SET claimed_by = NULL, lease_expires_at = NULL, updated_at = now()
     WHERE key = $1
       AND (claimed_by = $2 OR claimed_by IS NULL)
     RETURNING *`,
    [key, worker]
  );
  if (res.rows.length === 0) throw new ConflictError(`Task '${key}' is not claimed by '${worker}'`);
  const task = rowToTask(res.rows[0]!);

  await appendEvent(db, {
    type: 'task.released',
    projectId: task.projectId,
    taskId: task.id,
    actor: worker,
    payload: { worker },
  });

  return task;
}

async function doCompleteTask(
  tx: pg.PoolClient,
  key: string,
  actor: string,
  output?: unknown
): Promise<Task> {
  const taskRes = await tx.query<{ id: string; project_id: string; state: string }>(
    'SELECT id, project_id, state FROM tasks WHERE key = $1 FOR UPDATE',
    [key]
  );
  if (taskRes.rows.length === 0) throw new NotFoundError(`Task '${key}' not found`);
  const { id: taskId, project_id: projectId } = taskRes.rows[0]!;

  const config = await projectConfig(tx, projectId);
  const doneState = config.doneState;

  const from = taskRes.rows[0]!.state;

  // Validate transition to done_state
  const allowed = allowedTransitions(config, from);
  if (allowed !== 'any' && !allowed.includes(doneState)) {
    throw new InvalidTransitionError(
      `Transition from '${from}' to done_state '${doneState}' is not allowed`
    );
  }

  const updated = await tx.query<TaskRow>(
    `UPDATE tasks
     SET state = $1, claimed_by = NULL, lease_expires_at = NULL, updated_at = now()
     WHERE id = $2
     RETURNING *`,
    [doneState, taskId]
  );
  const task = rowToTask(updated.rows[0]!);

  const event = await appendEvent(tx, {
    type: 'task.state_changed',
    projectId,
    taskId,
    actor,
    payload: { from, to: doneState, output },
  });

  await onStateEntered(tx, task, String(event.id));

  return task;
}

export async function completeTask(
  db: Db,
  key: string,
  actor: string,
  output?: unknown
): Promise<Task> {
  if ('totalCount' in db) {
    return withTransaction(db as pg.Pool, (tx) => doCompleteTask(tx, key, actor, output));
  }
  return doCompleteTask(db as pg.PoolClient, key, actor, output);
}

export async function markTaskExternalDeleted(
  db: Db,
  provider: string,
  externalId: string,
  actor: string,
  scope?: ExternalTaskScope
): Promise<Task | null> {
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
    params
  );
  if (updated.rows.length === 0) return null;
  const task = rowToTask(updated.rows[0]!);
  await appendEvent(db, {
    type: 'task.external_deleted',
    projectId: task.projectId,
    taskId: task.id,
    actor,
    payload: { provider, externalId },
  });
  return task;
}

export async function restoreTaskExternal(
  db: Db,
  provider: string,
  externalId: string,
  actor: string,
  scope?: ExternalTaskScope
): Promise<Task | null> {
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
    params
  );
  if (updated.rows.length === 0) return null;
  const task = rowToTask(updated.rows[0]!);
  await appendEvent(db, {
    type: 'task.external_restored',
    projectId: task.projectId,
    taskId: task.id,
    actor,
    payload: { provider, externalId },
  });
  return task;
}

// Resolve the owning project for a task key, used by the server to authorize
// project-scoped access without embedding schema SQL in the HTTP layer.
export async function getTaskProjectScope(
  db: Db,
  key: string
): Promise<{ projectId: string } | null> {
  const res = await db.query<{ project_id: string }>(
    `SELECT project_id FROM tasks WHERE key = $1`,
    [key]
  );
  if (res.rows.length === 0) return null;
  return { projectId: res.rows[0]!.project_id };
}
