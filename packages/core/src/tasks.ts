import type pg from 'pg';
import type { Db, Task } from './types.js';
import { NotFoundError, ConflictError, InvalidTransitionError } from './errors.js';
import { appendEvent } from './events.js';
import { allowedTransitions } from './config.js';
import { onStateEntered } from './policy.js';
import { withTransaction } from './db.js';

function rowToTask(row: {
  id: string;
  board_id: string;
  key: string;
  title: string;
  description: string;
  state: string;
  external_provider: string | null;
  external_id: string | null;
  claimed_by: string | null;
  lease_expires_at: Date | null;
  created_at: Date;
  updated_at: Date;
}): Task {
  return {
    id: row.id,
    boardId: row.board_id,
    key: row.key,
    title: row.title,
    description: row.description,
    state: row.state,
    externalProvider: row.external_provider,
    externalId: row.external_id,
    claimedBy: row.claimed_by,
    leaseExpiresAt: row.lease_expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// Allocate next task key within a transaction
async function allocateKey(tx: pg.PoolClient, boardId: string, boardName: string): Promise<string> {
  const res = await tx.query<{ next_task_seq: number }>(
    `UPDATE boards SET next_task_seq = next_task_seq + 1 WHERE id = $1 RETURNING next_task_seq`,
    [boardId]
  );
  const seq = res.rows[0]!.next_task_seq;
  // prefix = board name uppercased, alphanumerics only, first 4 chars
  const prefix = boardName.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
  return `${prefix}-${seq}`;
}

async function doCreateTask(
  tx: pg.PoolClient,
  t: {
    board: string;
    title: string;
    description?: string;
    state?: string;
    externalProvider?: string;
    externalId?: string;
    actor?: string;
  }
): Promise<Task> {
  const boardRes = await tx.query<{ id: string; name: string; config: { initialState: string } }>(
    'SELECT id, name, config FROM boards WHERE name = $1',
    [t.board]
  );
  if (boardRes.rows.length === 0) {
    throw new NotFoundError(`Board '${t.board}' not found`);
  }
  const board = boardRes.rows[0]!;
  const initialState = t.state ?? board.config.initialState;
  const key = await allocateKey(tx, board.id, board.name);

  const taskRes = await tx.query<{
    id: string; board_id: string; key: string; title: string; description: string;
    state: string; external_provider: string | null; external_id: string | null;
    claimed_by: string | null; lease_expires_at: Date | null;
    created_at: Date; updated_at: Date;
  }>(
    `INSERT INTO tasks (board_id, key, title, description, state, external_provider, external_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [board.id, key, t.title, t.description ?? '', initialState,
     t.externalProvider ?? null, t.externalId ?? null]
  );
  const task = rowToTask(taskRes.rows[0]!);

  const event = await appendEvent(tx, {
    type: 'task.created',
    boardId: board.id,
    taskId: task.id,
    actor: t.actor ?? 'system',
    payload: { key, title: t.title, state: initialState },
  });

  // Trigger policy on initial state entry
  await onStateEntered(tx, task, String(event.id));

  return task;
}

export async function createTask(
  db: Db,
  t: {
    board: string;
    title: string;
    description?: string;
    state?: string;
    externalProvider?: string;
    externalId?: string;
    actor?: string;
  }
): Promise<Task> {
  if ('totalCount' in db) {
    return withTransaction(db as pg.Pool, (tx) => doCreateTask(tx, t));
  }
  return doCreateTask(db as pg.PoolClient, t);
}

export async function getTask(db: Db, key: string): Promise<Task | null> {
  const res = await db.query<{
    id: string; board_id: string; key: string; title: string; description: string;
    state: string; external_provider: string | null; external_id: string | null;
    claimed_by: string | null; lease_expires_at: Date | null;
    created_at: Date; updated_at: Date;
  }>(
    'SELECT * FROM tasks WHERE key = $1',
    [key]
  );
  if (res.rows.length === 0) return null;
  return rowToTask(res.rows[0]!);
}

export async function getTaskByExternal(
  db: Db,
  provider: string,
  externalId: string
): Promise<Task | null> {
  const res = await db.query<{
    id: string; board_id: string; key: string; title: string; description: string;
    state: string; external_provider: string | null; external_id: string | null;
    claimed_by: string | null; lease_expires_at: Date | null;
    created_at: Date; updated_at: Date;
  }>(
    'SELECT * FROM tasks WHERE external_provider = $1 AND external_id = $2',
    [provider, externalId]
  );
  if (res.rows.length === 0) return null;
  return rowToTask(res.rows[0]!);
}

export async function listTasks(
  db: Db,
  f: { board?: string; state?: string; claimedBy?: string }
): Promise<Task[]> {
  const conditions: string[] = [];
  const params: unknown[] = [];
  let idx = 1;

  if (f.board !== undefined) {
    conditions.push(`t.board_id = (SELECT id FROM boards WHERE name = $${idx++})`);
    params.push(f.board);
  }
  if (f.state !== undefined) {
    conditions.push(`t.state = $${idx++}`);
    params.push(f.state);
  }
  if (f.claimedBy !== undefined) {
    conditions.push(`t.claimed_by = $${idx++}`);
    params.push(f.claimedBy);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const res = await db.query<{
    id: string; board_id: string; key: string; title: string; description: string;
    state: string; external_provider: string | null; external_id: string | null;
    claimed_by: string | null; lease_expires_at: Date | null;
    created_at: Date; updated_at: Date;
  }>(`SELECT t.* FROM tasks t ${where} ORDER BY t.created_at`, params);
  return res.rows.map(rowToTask);
}

async function doMoveTask(
  tx: pg.PoolClient,
  key: string,
  to: string,
  actor: string
): Promise<Task> {
  const taskRes = await tx.query<{
    id: string; board_id: string; key: string; title: string; description: string;
    state: string; external_provider: string | null; external_id: string | null;
    claimed_by: string | null; lease_expires_at: Date | null;
    created_at: Date; updated_at: Date;
  }>(
    'SELECT * FROM tasks WHERE key = $1 FOR UPDATE',
    [key]
  );
  if (taskRes.rows.length === 0) throw new NotFoundError(`Task '${key}' not found`);
  const task = rowToTask(taskRes.rows[0]!);

  const boardRes = await tx.query<{ config: { states: Record<string, unknown> } }>(
    'SELECT config FROM boards WHERE id = $1',
    [task.boardId]
  );
  if (boardRes.rows.length === 0) throw new NotFoundError(`Board not found`);
  const boardConfig = boardRes.rows[0]!.config as import('./config.js').BoardConfig;

  // Validate transition
  const allowed = allowedTransitions(boardConfig, task.state);
  if (allowed !== 'any' && !allowed.includes(to)) {
    throw new InvalidTransitionError(
      `Transition from '${task.state}' to '${to}' is not allowed`
    );
  }
  if (!boardConfig.states[to]) {
    throw new InvalidTransitionError(`State '${to}' is not declared in board config`);
  }

  const from = task.state;

  const updated = await tx.query<{
    id: string; board_id: string; key: string; title: string; description: string;
    state: string; external_provider: string | null; external_id: string | null;
    claimed_by: string | null; lease_expires_at: Date | null;
    created_at: Date; updated_at: Date;
  }>(
    `UPDATE tasks SET state = $1, updated_at = now() WHERE id = $2 RETURNING *`,
    [to, task.id]
  );
  const movedTask = rowToTask(updated.rows[0]!);

  const event = await appendEvent(tx, {
    type: 'task.state_changed',
    boardId: task.boardId,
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
  const updated = await db.query<{
    id: string; board_id: string; key: string; title: string; description: string;
    state: string; external_provider: string | null; external_id: string | null;
    claimed_by: string | null; lease_expires_at: Date | null;
    created_at: Date; updated_at: Date;
  }>(
    `UPDATE tasks
     SET claimed_by = $1, lease_expires_at = now() + ($2::int * interval '1 second'), updated_at = now()
     WHERE key = $3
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
    boardId: claimed.boardId,
    taskId: claimed.id,
    actor: worker,
    payload: { worker, ttlSeconds: ttl },
  });

  return claimed;
}

export async function claimNext(
  db: Db,
  board: string,
  state: string,
  worker: string,
  ttlSeconds?: number
): Promise<Task | null> {
  const ttl = ttlSeconds ?? 3600;

  // Resolve board id
  const boardRes = await db.query<{ id: string }>(
    'SELECT id FROM boards WHERE name = $1',
    [board]
  );
  if (boardRes.rows.length === 0) return null;
  const boardId = boardRes.rows[0]!.id;

  const res = await db.query<{
    id: string; board_id: string; key: string; title: string; description: string;
    state: string; external_provider: string | null; external_id: string | null;
    claimed_by: string | null; lease_expires_at: Date | null;
    created_at: Date; updated_at: Date;
  }>(
    `UPDATE tasks
     SET claimed_by = $1, lease_expires_at = now() + ($2::int * interval '1 second'), updated_at = now()
     WHERE id = (
       SELECT id FROM tasks
       WHERE board_id = $3 AND state = $4
         AND (claimed_by IS NULL OR lease_expires_at < now())
       ORDER BY created_at
       FOR UPDATE SKIP LOCKED
       LIMIT 1
     )
     RETURNING *`,
    [worker, ttl, boardId, state]
  );

  if (res.rows.length === 0) return null;
  const task = rowToTask(res.rows[0]!);

  await appendEvent(db, {
    type: 'task.claimed',
    boardId: task.boardId,
    taskId: task.id,
    actor: worker,
    payload: { worker, ttlSeconds: ttl },
  });

  return task;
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

  const res = await db.query<{
    id: string; board_id: string; key: string; title: string; description: string;
    state: string; external_provider: string | null; external_id: string | null;
    claimed_by: string | null; lease_expires_at: Date | null;
    created_at: Date; updated_at: Date;
  }>(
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
    boardId: task.boardId,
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
  const taskRes = await tx.query<{ id: string; board_id: string; state: string }>(
    'SELECT id, board_id, state FROM tasks WHERE key = $1 FOR UPDATE',
    [key]
  );
  if (taskRes.rows.length === 0) throw new NotFoundError(`Task '${key}' not found`);
  const { id: taskId, board_id: boardId } = taskRes.rows[0]!;

  const boardRes = await tx.query<{ config: { doneState: string; states: Record<string, unknown> } }>(
    'SELECT config FROM boards WHERE id = $1',
    [boardId]
  );
  if (boardRes.rows.length === 0) throw new NotFoundError(`Board not found`);
  const boardConfig = boardRes.rows[0]!.config as import('./config.js').BoardConfig;
  const doneState = boardConfig.doneState;

  const from = taskRes.rows[0]!.state;

  // Validate transition to done_state
  const allowed = allowedTransitions(boardConfig, from);
  if (allowed !== 'any' && !allowed.includes(doneState)) {
    throw new InvalidTransitionError(
      `Transition from '${from}' to done_state '${doneState}' is not allowed`
    );
  }

  const updated = await tx.query<{
    id: string; board_id: string; key: string; title: string; description: string;
    state: string; external_provider: string | null; external_id: string | null;
    claimed_by: string | null; lease_expires_at: Date | null;
    created_at: Date; updated_at: Date;
  }>(
    `UPDATE tasks
     SET state = $1, claimed_by = NULL, lease_expires_at = NULL, updated_at = now()
     WHERE id = $2
     RETURNING *`,
    [doneState, taskId]
  );
  const task = rowToTask(updated.rows[0]!);

  const event = await appendEvent(tx, {
    type: 'task.state_changed',
    boardId,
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
