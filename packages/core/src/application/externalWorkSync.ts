import {
  addComment,
} from '../comments.js';
import { appendEvent } from '../events.js';
import {
  createExternalTaskForProjectIfAbsent,
  getProjectTask,
  getTaskByExternal,
  listTasks,
  markTaskExternalDeleted,
  moveProjectTask,
  restoreTaskExternal,
  updateProjectTaskMetadata,
  type TaskMetadata,
  type TaskMetadataAutomation,
} from '../tasks.js';
import { InvalidTransitionError } from '../errors.js';
import type {
  Db,
  Task,
} from '../types.js';

export interface ExternalWorkScope {
  projectId: string;
  projectSlug: string;
  initialState: string;
}

export interface ExternalWorkItemInput {
  provider: string;
  externalId: string;
  title: string;
  description?: string;
  state?: string;
  metadata?: {
    automation?: TaskMetadataAutomation;
  };
  scope: ExternalWorkScope;
  actor: string;
}

type TaskRow = {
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

function rowToTask(row: TaskRow): Task {
  return {
    id: row.id,
    projectId: row.project_id,
    key: row.key,
    title: row.title,
    description: row.description,
    state: row.state,
    metadata: row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
      ? row.metadata as Record<string, unknown>
      : {},
    externalProvider: row.external_provider,
    externalId: row.external_id,
    externalDeletedAt: row.external_deleted_at,
    claimedBy: row.claimed_by,
    leaseExpiresAt: row.lease_expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

type WorkflowConfigRow = {
  config: unknown;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function stateRequiresArtifactVerify(config: unknown, state: string): boolean {
  const workflow = asRecord(config);
  const states = asRecord(workflow?.['states']);
  const stateConfig = asRecord(states?.[state]);
  if (!workflow || !states || !stateConfig) return true;

  const onRunFinished = asRecord(stateConfig['onRunFinished']) ?? asRecord(stateConfig['on_run_finished']);
  const actions = Array.isArray(onRunFinished?.['actions']) ? onRunFinished['actions'] : [];
  return actions.some((candidate) => {
    const action = asRecord(candidate);
    return action?.['type'] === 'artifact.verify' && action['required'] !== false;
  });
}

function metadataWithExternalAutomation(
  existingMetadata: TaskMetadata,
  externalMetadata: ExternalWorkItemInput['metadata'],
): TaskMetadata {
  const next = { ...existingMetadata };
  if (externalMetadata && Object.prototype.hasOwnProperty.call(externalMetadata, 'automation')) {
    next.automation = externalMetadata['automation'];
  } else {
    delete next.automation;
  }
  return next;
}

async function syncExternalAutomationMetadata(
  db: Db,
  task: Task,
  input: ExternalWorkItemInput,
): Promise<Task> {
  const nextMetadata = metadataWithExternalAutomation(task.metadata, input.metadata);
  if (JSON.stringify(nextMetadata) === JSON.stringify(task.metadata)) return task;
  return updateProjectTaskMetadata(db, {
    projectId: input.scope.projectId,
    taskKey: task.key,
  }, nextMetadata, input.actor);
}

export async function recordExternalDelivery(
  db: Db,
  provider: string,
  deliveryId: string
): Promise<boolean> {
  const inserted = await db.query(
    `INSERT INTO processed_webhooks (provider, delivery_id)
     VALUES ($1, $2)
     ON CONFLICT (provider, delivery_id) DO NOTHING`,
    [provider, deliveryId]
  );
  return inserted.rowCount !== 0;
}

export async function upsertExternalWorkItem(
  db: Db,
  input: ExternalWorkItemInput
): Promise<{ task: Task; action: 'created' | 'unchanged' }> {
  const existing = await getTaskByExternal(db, input.provider, input.externalId, {
    projectId: input.scope.projectId,
  });
  if (existing) {
    return {
      task: await syncExternalAutomationMetadata(db, existing, input),
      action: 'unchanged',
    };
  }

  return createExternalWorkItemAfterLookup(db, input);
}

async function createExternalWorkItemAfterLookup(
  db: Db,
  input: ExternalWorkItemInput,
): Promise<{ task: Task; action: 'created' | 'unchanged' }> {
  const task = await createExternalTaskForProjectIfAbsent(db, input.scope.projectId, {
    title: input.title,
    description: input.description,
    state: input.state ?? input.scope.initialState,
    externalProvider: input.provider,
    externalId: input.externalId,
    metadata: metadataWithExternalAutomation({}, input.metadata),
    actor: input.actor,
  });
  if (task) {
    return { task, action: 'created' };
  }
  const raced = await getTaskByExternal(db, input.provider, input.externalId, {
    projectId: input.scope.projectId,
  });
  if (!raced) {
    throw new Error(`external work item ${input.provider}:${input.externalId} was not created and could not be reloaded`);
  }
  return {
    task: await syncExternalAutomationMetadata(db, raced, input),
    action: 'unchanged',
  };
}

export async function moveExternalWorkItem(
  db: Db,
  input: ExternalWorkItemInput & { to: string; createState?: string }
): Promise<{ task: Task; action: 'created' | 'moved' | 'unchanged' }> {
  const existing = await getTaskByExternal(db, input.provider, input.externalId, {
    projectId: input.scope.projectId,
  });
  const task = existing
    ? existing
    : (await upsertExternalWorkItem(db, {
        ...input,
        state: input.createState ?? input.scope.initialState,
      })).task;
  const metadataSyncedTask = await syncExternalAutomationMetadata(db, task, input);

  if (metadataSyncedTask.state === input.to) {
    return { task: metadataSyncedTask, action: existing ? 'unchanged' : 'created' };
  }

  const moved = await moveProjectTask(db, input.scope.projectId, metadataSyncedTask.key, input.to, input.actor);
  return { task: moved, action: existing ? 'moved' : 'created' };
}

// Move a task identified by its project-local key (not by external id). Used when
// an agent-opened PR carries an `agentboard/<taskKey>-<runId>` head branch: the
// originating task may belong to another provider (e.g. Jira), so we move it by
// key instead of creating a duplicate github_prs work item.
export async function moveExternalWorkItemByKey(
  db: Db,
  input: {
    scope: Pick<ExternalWorkScope, 'projectId'>;
    taskKey: string;
    to: string;
    actor: string;
  }
): Promise<{ task: Task | null; action: 'moved' | 'unchanged' | 'task_not_found' }> {
  const task = await getProjectTask(db, { projectId: input.scope.projectId, taskKey: input.taskKey });
  if (!task) return { task: null, action: 'task_not_found' };
  if (task.state === input.to) return { task, action: 'unchanged' };
  try {
    const moved = await moveProjectTask(db, input.scope.projectId, task.key, input.to, input.actor);
    return { task: moved, action: 'moved' };
  } catch (err: unknown) {
    if (err instanceof InvalidTransitionError) return { task, action: 'unchanged' };
    throw err;
  }
}

export async function getExternalWorkItemVerificationGate(
  db: Db,
  input: {
    scope: Pick<ExternalWorkScope, 'projectId'>;
    taskKey: string;
    runIdPrefix?: string | null;
  }
): Promise<{
  task: Task | null;
  passed: boolean;
  reason: 'task_not_found'
    | 'verify_not_required'
    | 'missing_verification'
    | 'missing_run_verification'
    | 'verify_failed'
    | null;
  lastEventType: 'workflow.verify_passed' | 'workflow.verify_failed' | null;
}> {
  const task = await getProjectTask(db, {
    projectId: input.scope.projectId,
    taskKey: input.taskKey,
  });
  if (!task) {
    return {
      task: null,
      passed: false,
      reason: 'task_not_found',
      lastEventType: null,
    };
  }

  const workflowRes = await db.query<WorkflowConfigRow>(
    'SELECT config FROM project_workflow WHERE project_id = $1',
    [input.scope.projectId]
  );
  if (!stateRequiresArtifactVerify(workflowRes.rows[0]?.config, task.state)) {
    return {
      task,
      passed: true,
      reason: 'verify_not_required',
      lastEventType: null,
    };
  }

  const runPrefix = input.runIdPrefix?.trim();
  const latest = runPrefix
    ? await db.query<{ type: 'workflow.verify_passed' | 'workflow.verify_failed' }>(
      `SELECT e.type
       FROM events e
       WHERE e.project_id = $1
         AND e.task_id = $2
         AND e.type IN ('workflow.verify_passed', 'workflow.verify_failed')
         AND (
           e.run_id IN (
             SELECT r.id
             FROM runs r
             WHERE r.task_id = $2
               AND replace(r.id::text, '-', '') LIKE $3
           )
           OR e.payload->>'runIdPrefix' = $4
         )
       ORDER BY e.id DESC
       LIMIT 1`,
      [input.scope.projectId, task.id, `${runPrefix}%`, runPrefix]
    )
    : await db.query<{ type: 'workflow.verify_passed' | 'workflow.verify_failed' }>(
      `SELECT type
       FROM events
       WHERE project_id = $1
         AND task_id = $2
         AND type IN ('workflow.verify_passed', 'workflow.verify_failed')
       ORDER BY id DESC
       LIMIT 1`,
      [input.scope.projectId, task.id]
    );
  const lastEventType = latest.rows[0]?.type ?? null;
  if (lastEventType === 'workflow.verify_passed') {
    return {
      task,
      passed: true,
      reason: null,
      lastEventType,
    };
  }

  return {
    task,
    passed: false,
    reason: lastEventType === 'workflow.verify_failed'
      ? 'verify_failed'
      : runPrefix
        ? 'missing_run_verification'
        : 'missing_verification',
    lastEventType,
  };
}

export async function alignExternalWorkItemState(
  db: Db,
  input: ExternalWorkItemInput & { to: string; createState?: string; forcedSource?: string }
): Promise<{ task: Task; action: 'created' | 'moved' | 'forced_aligned' | 'unchanged' }> {
  const existing = await getTaskByExternal(db, input.provider, input.externalId, {
    projectId: input.scope.projectId,
  });
  if (!existing) {
    return moveExternalWorkItem(db, input);
  }
  const metadataSyncedTask = await syncExternalAutomationMetadata(db, existing, input);
  if (metadataSyncedTask.state === input.to) {
    return { task: metadataSyncedTask, action: 'unchanged' };
  }

  try {
    const moved = await moveProjectTask(db, input.scope.projectId, metadataSyncedTask.key, input.to, input.actor);
    return { task: moved, action: 'moved' };
  } catch (err: unknown) {
    if (!(err instanceof InvalidTransitionError)) throw err;
    const forced = await forceAlignExternalWorkItemState(db, {
      task: metadataSyncedTask,
      to: input.to,
      actor: input.actor,
      source: input.forcedSource ?? 'external-sync',
    });
    return { task: forced, action: 'forced_aligned' };
  }
}

export async function deleteExternalWorkItem(
  db: Db,
  input: {
    provider: string;
    externalId: string;
    scope: ExternalWorkScope;
    actor: string;
  }
): Promise<{ task: Task | null; action: 'deleted' | 'not_found' }> {
  const task = await markTaskExternalDeleted(db, input.provider, input.externalId, input.actor, {
    projectId: input.scope.projectId,
  });
  return task
    ? { task, action: 'deleted' }
    : { task: null, action: 'not_found' };
}

export async function restoreExternalWorkItem(
  db: Db,
  input: {
    provider: string;
    externalId: string;
    scope: ExternalWorkScope;
    actor: string;
  }
): Promise<{ task: Task | null; action: 'restored' | 'unchanged' | 'not_found' }> {
  const existing = await getTaskByExternal(db, input.provider, input.externalId, {
    projectId: input.scope.projectId,
  });
  if (!existing) return { task: null, action: 'not_found' };
  if (!existing.externalDeletedAt) return { task: existing, action: 'unchanged' };
  const restored = await restoreTaskExternal(db, input.provider, input.externalId, input.actor, {
    projectId: input.scope.projectId,
  });
  return restored
    ? { task: restored, action: 'restored' }
    : { task: existing, action: 'unchanged' };
}

export function listExternalWorkItems(
  db: Db,
  input: {
    scope: Pick<ExternalWorkScope, 'projectId'>;
    provider: string;
  }
): Promise<Task[]> {
  return listTasks(db, {
    projectId: input.scope.projectId,
    externalProvider: input.provider,
  });
}

export async function addExternalComment(
  db: Db,
  input: {
    provider: string;
    externalId: string;
    scope: ExternalWorkScope;
    author: string;
    body: string;
    externalCommentId?: string;
  }
): Promise<{ task: Task | null; action: 'added' | 'deduplicated' | 'task_not_found' }> {
  const task = await getTaskByExternal(db, input.provider, input.externalId, {
    projectId: input.scope.projectId,
  });
  if (!task) return { task: null, action: 'task_not_found' };

  const comment = await addComment(db, { projectId: input.scope.projectId, taskKey: task.key }, {
    author: input.author,
    body: input.body,
    externalId: input.externalCommentId,
  });
  return {
    task,
    action: comment ? 'added' : 'deduplicated',
  };
}

async function forceAlignExternalWorkItemState(
  db: Db,
  input: {
    task: Task;
    to: string;
    actor: string;
    source: string;
  }
): Promise<Task> {
  const from = input.task.state;
  const updated = await db.query<TaskRow>(
    `UPDATE tasks SET state = $1, updated_at = now() WHERE id = $2 RETURNING *`,
    [input.to, input.task.id]
  );
  const aligned = rowToTask(updated.rows[0]!);
  await appendEvent(db, {
    type: 'task.state_changed',
    projectId: input.task.projectId,
    taskId: input.task.id,
    actor: input.actor,
    payload: { from, to: input.to, forced: true, source: input.source },
  });
  return aligned;
}

export async function recordExternalWorkEvent(
  db: Db,
  input: {
    scope: Pick<ExternalWorkScope, 'projectId'>;
    actor: string;
    type?: string;
    taskId?: string;
    payload: Record<string, unknown>;
  }
): Promise<void> {
  await appendEvent(db, {
    type: input.type ?? 'webhook.received',
    projectId: input.scope.projectId,
    taskId: input.taskId,
    actor: input.actor,
    payload: input.payload,
  });
}

export async function recordIntegrationEvent(
  db: Db,
  input: {
    type: string;
    projectId?: string;
    taskId?: string;
    runId?: string;
    actor: string;
    payload: Record<string, unknown>;
  }
): Promise<void> {
  await appendEvent(db, {
    type: input.type,
    projectId: input.projectId,
    taskId: input.taskId,
    runId: input.runId,
    actor: input.actor,
    payload: input.payload,
  });
}
