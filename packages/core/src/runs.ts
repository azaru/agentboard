import type pg from 'pg';
import type { AgentProfileSnapshot, Db, Run, RunStatus, Task } from './types.js';
import { NotFoundError, ConflictError, ValidationError } from './errors.js';
import { appendEvent } from './events.js';
import { withTransaction } from './db.js';
import { resolveAgentProfileForTask } from './agentProfiles.js';
import {
  loadStateAgentProfileRouting,
  selectAgentProfileByRouting,
  type AgentProfileRoutingDecision,
} from './agentProfileRouting.js';
import { outputWithNormalizedUsage } from './runUsage.js';
import type { ProjectTaskRef } from './tasks.js';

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

type PendingRunTask = Pick<Task, 'id' | 'projectId' | 'key' | 'title' | 'description' | 'state'>;

export type PendingRunAgentProfile = {
  profileId: string | null;
  snapshot: AgentProfileSnapshot | Record<string, unknown>;
};

export type CreatePendingRunInput = {
  taskRef?: ProjectTaskRef;
  task?: PendingRunTask;
  workflow: string;
  workflowConfig?: unknown;
  agentProfileKey?: string;
  agentProfileFallbackKey?: string;
  dedupKey?: string | null;
  actor?: string;
  agentProfile?: PendingRunAgentProfile;
  eventPayload?: Record<string, unknown>;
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

async function getPendingRunTask(db: Db, input: CreatePendingRunInput): Promise<PendingRunTask> {
  if (input.task) return input.task;
  if (input.taskRef) {
    const taskRes = await db.query<{
      id: string;
      project_id: string;
      key: string;
      title: string;
      description: string;
      state: string;
    }>(
      'SELECT id, project_id, key, title, description, state FROM tasks WHERE project_id = $1 AND key = $2',
      [input.taskRef.projectId, input.taskRef.taskKey]
    );
    if (taskRes.rows.length === 0) {
      throw new NotFoundError(`Task '${input.taskRef.taskKey}' not found in project '${input.taskRef.projectId}'`);
    }
    const task = taskRes.rows[0]!;
    return {
      id: task.id,
      projectId: task.project_id,
      key: task.key,
      title: task.title,
      description: task.description,
      state: task.state,
    };
  }
  throw new NotFoundError('Task project scope is required');
}

async function resolvePendingRunAgentProfile(
  db: Db,
  task: PendingRunTask,
  input: CreatePendingRunInput
): Promise<PendingRunAgentProfile & { routingDecision?: AgentProfileRoutingDecision }> {
  if (input.agentProfile) return input.agentProfile;
  if (input.agentProfileKey) {
    const agentProfile = await resolveAgentProfileForTask(db, task.id, input.workflow, input.agentProfileKey);
    return {
      profileId: agentProfile.profileId,
      snapshot: agentProfile.snapshot,
      routingDecision: {
        agentProfileKey: input.agentProfileKey,
        reason: 'explicit',
        taskType: null,
      },
    };
  }

  const stateRouting = await loadStateAgentProfileRouting(db, {
    projectId: task.projectId,
    state: task.state,
  });
  const routingDecision = selectAgentProfileByRouting({
    task,
    workflowConfig: input.workflowConfig,
    routing: stateRouting.routing,
    fallbackAgentProfile: input.agentProfileFallbackKey ?? stateRouting.fallbackAgentProfile,
  });
  const agentProfile = await resolveAgentProfileForTask(
    db,
    task.id,
    input.workflow,
    routingDecision.agentProfileKey
  );
  return {
    profileId: agentProfile.profileId,
    snapshot: agentProfile.snapshot,
    routingDecision,
  };
}

function snapshotStringValue(snapshot: AgentProfileSnapshot | Record<string, unknown>, key: string): string | undefined {
  const value = (snapshot as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : undefined;
}

async function doCreatePendingRun(db: Db, input: CreatePendingRunInput): Promise<Run | null> {
  const task = await getPendingRunTask(db, input);
  try {
    const agentProfile = await resolvePendingRunAgentProfile(db, task, input);
    const res = await db.query<RunRow>(
      `INSERT INTO runs (
         task_id, workflow, dedup_key, status, workflow_config, agent_profile_id, agent_profile_snapshot
       )
       VALUES ($1, $2, $3, 'pending', $4, $5, $6)
      RETURNING *`,
      [
        task.id,
        input.workflow,
        input.dedupKey ?? null,
        JSON.stringify(input.workflowConfig ?? {}),
        agentProfile.profileId,
        JSON.stringify(agentProfile.snapshot),
      ]
    );
    const run = rowToRun(res.rows[0]!);
    const profileKey = snapshotStringValue(agentProfile.snapshot, 'key');
    const capability = snapshotStringValue(agentProfile.snapshot, 'capability');

    await appendEvent(db, {
      type: 'run.created',
      projectId: task.projectId,
      taskId: task.id,
      runId: run.id,
      actor: input.actor ?? 'system',
      payload: {
        workflow: input.workflow,
        dedupKey: input.dedupKey ?? null,
        ...(profileKey ? { agentProfile: profileKey } : {}),
        ...(capability ? { capability } : {}),
        ...(agentProfile.routingDecision && agentProfile.routingDecision.reason !== 'none'
          ? { agentProfileRouting: agentProfile.routingDecision }
          : {}),
        ...(input.eventPayload ?? {}),
      },
    });

    return run;
  } catch (err: unknown) {
    if (isUniqueViolation(err)) return null;
    throw err;
  }
}

export async function createPendingRun(db: Db, input: CreatePendingRunInput): Promise<Run | null> {
  if ('totalCount' in db) {
    return withTransaction(db as pg.Pool, (tx) => doCreatePendingRun(tx, input));
  }
  return doCreatePendingRun(db as pg.PoolClient, input);
}

export async function createRun(
  db: Db,
  r: {
    taskKey: string;
    projectId: string;
    workflow: string;
    workflowConfig?: unknown;
    agentProfileKey?: string;
    dedupKey?: string;
    actor?: string;
  }
): Promise<Run | null> {
  return createPendingRun(db, {
    taskRef: { projectId: r.projectId, taskKey: r.taskKey },
    workflow: r.workflow,
    workflowConfig: r.workflowConfig,
    agentProfileKey: r.agentProfileKey,
    dedupKey: r.dedupKey,
    actor: r.actor,
  });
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
  if (f.taskKey !== undefined && !f.projectId) {
    throw new ValidationError(
      'projectId is required when filtering runs by taskKey',
      ['projectId is required when filtering runs by taskKey']
    );
  }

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
    conditions.push(`t.project_id = $${idx++}`);
    params.push(f.projectId);
    conditions.push(`t.key = $${idx++}`);
    params.push(f.taskKey);
  } else if (f.projectId) {
    conditions.push(`t.project_id = $${idx++}`);
    params.push(f.projectId);
  }
  if (f.capabilities && f.capabilities.length > 0) {
    conditions.push(`COALESCE(NULLIF(r.agent_profile_snapshot->>'capability', ''), r.workflow) = ANY($${idx++})`);
    params.push(f.capabilities);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const limit = f.limit ?? 100;

  const res = await db.query<RunRow & { task_key: string; project_id: string }>(
    `SELECT r.*, t.key AS task_key, t.project_id AS project_id
     FROM runs r
     JOIN tasks t ON t.id = r.task_id
     ${where}
     ORDER BY r.created_at DESC
     LIMIT ${limit}`,
    params
  );

  return res.rows.map((row) => ({
    ...rowToRun(row),
    task: { key: row.task_key, projectId: row.project_id },
  }));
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

  // Get project_id for event
  const taskRes = await db.query<{ project_id: string }>(
    'SELECT project_id FROM tasks WHERE id = $1',
    [run.taskId]
  );

  await appendEvent(db, {
    type: 'run.started',
    projectId: taskRes.rows[0]?.project_id,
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
  r: { worker: string; status: 'succeeded' | 'failed' | 'waiting_on_human'; output?: unknown; error?: string; usage?: unknown }
): Promise<Run> {
  const normalized = outputWithNormalizedUsage(r.output, r.usage);
  const res = await tx.query<RunRow>(
    `UPDATE runs
     SET status = $1, output = $2, error = $3, finished_at = now()
     WHERE id = $4
       AND status = 'running'
       AND worker = $5
     RETURNING *`,
    [r.status, JSON.stringify(normalized.output ?? {}), r.error ?? null, id, r.worker]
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

  const taskRes = await tx.query<{ project_id: string }>(
    'SELECT project_id FROM tasks WHERE id = $1',
    [run.taskId]
  );
  const projectId = taskRes.rows[0]?.project_id;

  const eventType = r.status === 'waiting_on_human' ? 'run.waiting_on_human' : 'run.finished';

  await appendEvent(tx, {
    type: eventType,
    projectId,
    taskId: run.taskId,
    runId: run.id,
    actor: r.worker,
    payload: { status: r.status, error: r.error ?? null },
  });

  if (normalized.usage) {
    const profile = run.agentProfileSnapshot as Record<string, unknown>;
    await appendEvent(tx, {
      type: 'run.usage_reported',
      projectId,
      taskId: run.taskId,
      runId: run.id,
      actor: r.worker,
      payload: {
        usage: normalized.usage,
        agentProfile: typeof profile['key'] === 'string' ? profile['key'] : null,
        executorKey: typeof profile['executorKey'] === 'string' ? profile['executorKey'] : null,
      },
    });
  }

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
  r: { worker: string; status: 'succeeded' | 'failed' | 'waiting_on_human'; output?: unknown; error?: string; usage?: unknown }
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

// Resolve the project scope and declared capability for a run, used by the
// server to authorize worker/adapter access without embedding schema SQL.
export async function getRunProjectScope(
  db: Db,
  runId: string
): Promise<{ taskKey: string; projectId: string; capability: string | null; workflow: string } | null> {
  const res = await db.query<{
    task_key: string;
    project_id: string;
    capability: string | null;
    workflow: string;
  }>(
    `SELECT
       t.key AS task_key,
       p.id AS project_id,
       r.agent_profile_snapshot->>'capability' AS capability,
       r.workflow
     FROM runs r
     JOIN tasks t ON t.id = r.task_id
     JOIN projects p ON p.id = t.project_id
     WHERE r.id = $1`,
    [runId]
  );
  if (res.rows.length === 0) return null;
  const row = res.rows[0]!;
  return {
    taskKey: row.task_key,
    projectId: row.project_id,
    capability: row.capability,
    workflow: row.workflow,
  };
}
