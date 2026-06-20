import type pg from 'pg';
import type { AgentProfileSnapshot, Db, Run, RunStatus } from './types.js';
import { NotFoundError, ConflictError } from './errors.js';
import { appendEvent } from './events.js';
import { withTransaction } from './db.js';
import { resolveAgentProfileForTask } from './agentProfiles.js';

type RunRow = {
  id: string;
  task_id: string;
  workflow: string;
  dedup_key: string | null;
  status: string;
  worker: string | null;
  workflow_config: unknown;
  agent_profile_id: string | null;
  agent_profile_snapshot: AgentProfileSnapshot | Record<string, unknown>;
  output: unknown;
  error: string | null;
  started_at: Date | null;
  finished_at: Date | null;
  created_at: Date;
};

function rowToRun(row: RunRow): Run {
  return {
    id: row.id,
    taskId: row.task_id,
    workflow: row.workflow,
    dedupKey: row.dedup_key,
    status: row.status as RunStatus,
    worker: row.worker,
    workflowConfig: row.workflow_config,
    agentProfileId: row.agent_profile_id,
    agentProfileSnapshot: row.agent_profile_snapshot ?? {},
    output: row.output,
    error: row.error,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    createdAt: row.created_at,
  };
}

export async function createRun(
  db: Db,
  r: {
    taskKey: string;
    workflow: string;
    workflowConfig?: unknown;
    agentProfileKey?: string;
    dedupKey?: string;
    actor?: string;
  }
): Promise<Run | null> {
  // Resolve task id
  const taskRes = await db.query<{ id: string; board_id: string }>(
    'SELECT id, board_id FROM tasks WHERE key = $1',
    [r.taskKey]
  );
  if (taskRes.rows.length === 0) throw new NotFoundError(`Task '${r.taskKey}' not found`);
  const task = taskRes.rows[0]!;

  try {
    const agentProfile = await resolveAgentProfileForTask(db, task.id, r.workflow, r.agentProfileKey);
    const res = await db.query<RunRow>(
      `INSERT INTO runs (
         task_id, workflow, dedup_key, status, workflow_config, agent_profile_id, agent_profile_snapshot
       )
       VALUES ($1, $2, $3, 'pending', $4, $5, $6)
       RETURNING *`,
      [
        task.id,
        r.workflow,
        r.dedupKey ?? null,
        JSON.stringify(r.workflowConfig ?? {}),
        agentProfile.profileId,
        JSON.stringify(agentProfile.snapshot),
      ]
    );
    const run = rowToRun(res.rows[0]!);

    await appendEvent(db, {
      type: 'run.created',
      boardId: task.board_id,
      taskId: task.id,
      runId: run.id,
      actor: r.actor ?? 'system',
      payload: {
        workflow: r.workflow,
        dedupKey: r.dedupKey ?? null,
        agentProfile: agentProfile.snapshot.key,
        capability: agentProfile.snapshot.capability,
      },
    });

    return run;
  } catch (err: unknown) {
    if (isUniqueViolation(err)) return null;
    throw err;
  }
}

export async function getRun(db: Db, id: string): Promise<Run | null> {
  const res = await db.query<RunRow>(
    'SELECT * FROM runs WHERE id = $1',
    [id]
  );
  if (res.rows.length === 0) return null;
  return rowToRun(res.rows[0]!);
}

export async function listRuns(
  db: Db,
  f: {
    status?: RunStatus;
    workflow?: string;
    taskKey?: string;
    projectId?: string | null;
    capabilities?: string[] | null;
    limit?: number;
  }
): Promise<Run[]> {
  const conditions: string[] = [];
  const params: unknown[] = [];
  let idx = 1;

  if (f.status !== undefined) {
    conditions.push(`r.status = $${idx++}`);
    params.push(f.status);
  }
  if (f.workflow !== undefined) {
    conditions.push(`r.workflow = $${idx++}`);
    params.push(f.workflow);
  }
  if (f.taskKey !== undefined) {
    conditions.push(`r.task_id = (SELECT id FROM tasks WHERE key = $${idx++})`);
    params.push(f.taskKey);
  }
  if (f.projectId) {
    conditions.push(`p.id = $${idx++}`);
    params.push(f.projectId);
  }
  if (f.capabilities && f.capabilities.length > 0) {
    conditions.push(`COALESCE(NULLIF(r.agent_profile_snapshot->>'capability', ''), r.workflow) = ANY($${idx++})`);
    params.push(f.capabilities);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const limit = f.limit ?? 100;

  const res = await db.query<RunRow & { task_key: string }>(
    `SELECT r.*, t.key AS task_key
     FROM runs r
     JOIN tasks t ON t.id = r.task_id
     JOIN projects p ON p.board_id = t.board_id
     ${where}
     ORDER BY r.created_at DESC
     LIMIT ${limit}`,
    params
  );

  return res.rows.map((row) => ({ ...rowToRun(row), task: { key: row.task_key } }));
}

export async function startRun(db: Db, id: string, worker: string): Promise<Run> {
  const res = await db.query<RunRow>(
    `UPDATE runs
     SET status = 'running', worker = $1, started_at = now()
     WHERE id = $2 AND status = 'pending'
     RETURNING *`,
    [worker, id]
  );

  if (res.rows.length === 0) {
    // Check if the run exists at all
    const existing = await db.query<{ status: string }>(
      'SELECT status FROM runs WHERE id = $1',
      [id]
    );
    if (existing.rows.length === 0) throw new NotFoundError(`Run '${id}' not found`);
    throw new ConflictError(`Run '${id}' is not in pending status (current: ${existing.rows[0]!.status})`);
  }

  const run = rowToRun(res.rows[0]!);

  // Get board_id for event
  const taskRes = await db.query<{ board_id: string }>(
    'SELECT board_id FROM tasks WHERE id = $1',
    [run.taskId]
  );

  await appendEvent(db, {
    type: 'run.started',
    boardId: taskRes.rows[0]?.board_id,
    taskId: run.taskId,
    runId: run.id,
    actor: worker,
    payload: { worker },
  });

  return run;
}

async function doFinishRun(
  tx: pg.PoolClient,
  id: string,
  r: { worker: string; status: 'succeeded' | 'failed' | 'waiting_on_human'; output?: unknown; error?: string }
): Promise<Run> {
  const res = await tx.query<RunRow>(
    `UPDATE runs
     SET status = $1, output = $2, error = $3, finished_at = now()
     WHERE id = $4
       AND status = 'running'
       AND worker = $5
     RETURNING *`,
    [r.status, JSON.stringify(r.output ?? {}), r.error ?? null, id, r.worker]
  );

  if (res.rows.length === 0) {
    const existing = await tx.query<{ status: string; worker: string | null }>(
      'SELECT status, worker FROM runs WHERE id = $1',
      [id]
    );
    if (existing.rows.length === 0) throw new NotFoundError(`Run '${id}' not found`);
    const row = existing.rows[0]!;
    if (row.status !== 'running') {
      throw new ConflictError(`Run '${id}' is not running (current: ${row.status})`);
    }
    throw new ConflictError(`Run '${id}' is owned by worker '${row.worker ?? 'unknown'}'`);
  }
  const run = rowToRun(res.rows[0]!);

  const taskRes = await tx.query<{ board_id: string }>(
    'SELECT board_id FROM tasks WHERE id = $1',
    [run.taskId]
  );

  const eventType = r.status === 'waiting_on_human' ? 'run.waiting_on_human' : 'run.finished';

  await appendEvent(tx, {
    type: eventType,
    boardId: taskRes.rows[0]?.board_id,
    taskId: run.taskId,
    runId: run.id,
    actor: r.worker,
    payload: { status: r.status, error: r.error ?? null },
  });

  // waiting_on_human: release the task lease atomically within the same transaction
  if (r.status === 'waiting_on_human') {
    await tx.query(
      `UPDATE tasks
       SET claimed_by = NULL, lease_expires_at = NULL, updated_at = now()
       WHERE id = $1 AND claimed_by = $2`,
      [run.taskId, r.worker]
    );
  }

  return run;
}

export async function finishRun(
  db: Db,
  id: string,
  r: { worker: string; status: 'succeeded' | 'failed' | 'waiting_on_human'; output?: unknown; error?: string }
): Promise<Run> {
  if ('totalCount' in db) {
    return withTransaction(db as pg.Pool, (tx) => doFinishRun(tx, id, r));
  }
  return doFinishRun(db as pg.PoolClient, id, r);
}

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code: string }).code === '23505'
  );
}
