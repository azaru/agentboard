import type pg from 'pg';
import type { Comment, ContextDoc, Db, Run, Task } from '../types.js';
import type { WorkflowConfig } from '../config.js';
import { NotFoundError, ClaimConflictError, ConflictError, InvalidTransitionError, ValidationError } from '../errors.js';
import { appendEvent } from '../events.js';
import { onStateEntered } from '../policy.js';
import { withTransaction } from '../db.js';
import { getProject } from '../projects.js';
import { attachContext, getContext } from '../context.js';
import { listComments } from '../comments.js';
import { createPendingRun, listRuns } from '../runs.js';
import { listDesignDecisions } from '../designDecisions.js';
import { enqueueSemanticMemoryIndexJob } from '../semanticMemory.js';
import { evaluatePolicyGates } from '../policyGates.js';
import { enqueueWorkItemTransitionJob } from '../workItemTransitionJobs.js';
import {
  decisionCheckActionsForExit,
  evaluateDecisionCheck,
  normalizeDecisionCheckAreas,
} from '../domain/decisionChecks.js';
import {
  claimTransitionTarget,
  evaluateExitRequirement,
  normalizeTransitionPrincipal,
  shouldMirrorExternalTransition,
  validateDeclaredTransition,
} from '../domain/taskTransitions.js';
import type { TransitionPrincipal } from '../domain/taskTransitions.js';
import {
  normalizeTaskMetadata,
  type TaskMetadata,
  type TaskMetadataFilter,
} from '../domain/taskMetadata.js';
import {
  allocateProjectTaskKey,
  claimTaskRow,
  completeTaskRow,
  insertTaskRow,
  insertTaskRowIfAbsent,
  markTaskExternalDeletedRow,
  moveTaskRowToState,
  queryClaimableTaskRow,
  queryCheckedChecklistItems,
  queryProjectTaskRow,
  queryProjectWorkflowConfig,
  queryTaskRowsByFilter,
  queryTaskRowByExternal,
  releaseTaskRow,
  restoreTaskExternalRow,
  rowToTask,
  updateTaskMetadataRow,
  type ExternalTaskScope,
} from '../infra/pg/taskRows.js';

export interface ProjectTaskRef {
  projectId: string;
  taskKey: string;
}

export interface ProjectTaskDetail {
  task: Task;
  context: ContextDoc[];
  runs: Run[];
}

export type { TransitionPrincipal } from '../domain/taskTransitions.js';

export type {
  ExternalTaskScope,
} from '../infra/pg/taskRows.js';

export type {
  TaskMetadata,
  TaskMetadataAutomation,
  TaskMetadataAutomationSource,
  TaskMetadataFilter,
} from '../domain/taskMetadata.js';

type TransitionActor = string | TransitionPrincipal;

function inTransaction<T>(db: Db, fn: (tx: pg.PoolClient) => Promise<T>): Promise<T> {
  return 'totalCount' in db
    ? withTransaction(db as pg.Pool, fn)
    : fn(db as pg.PoolClient);
}

export function validateTaskMetadata(value: unknown): TaskMetadata {
  const { metadata, errors } = normalizeTaskMetadata(value);
  if (errors.length === 1 && errors[0] === 'metadata must be an object') {
    throw new ValidationError('metadata must be an object', errors);
  }
  if (errors.length > 0) throw new ValidationError('Invalid task metadata', errors);
  return metadata;
}

function taskNotFoundMessage(value: ProjectTaskRef): string {
  return `Task '${value.taskKey}' not found in project '${value.projectId}'`;
}

function resolveInitialTaskState(config: WorkflowConfig, requestedState?: string): string {
  const initialState = requestedState ?? config.initialState;
  if (!config.states[initialState]) {
    throw new ValidationError(
      `State '${initialState}' is not declared in project config`,
      [`State '${initialState}' is not declared in project config`],
    );
  }
  return initialState;
}

async function recordTaskCreated(
  tx: pg.PoolClient,
  input: {
    projectId: string;
    task: Task;
    key: string;
    title: string;
    state: string;
    metadata: TaskMetadata;
    actor?: string;
  },
): Promise<void> {
  await enqueueSemanticMemoryIndexJob({
    db: tx,
    projectId: input.projectId,
    sourceType: 'task',
    sourceId: input.task.id,
    reason: 'task.created',
  });

  const event = await appendEvent(tx, {
    type: 'task.created',
    projectId: input.projectId,
    taskId: input.task.id,
    actor: input.actor ?? 'system',
    payload: {
      key: input.key,
      title: input.title,
      state: input.state,
      metadata: input.metadata,
    },
  });

  await onStateEntered(tx, input.task, String(event.id));
}

async function doCreateTask(
  tx: pg.PoolClient,
  project: { id: string; config: WorkflowConfig },
  t: {
    title: string;
    description?: string;
    state?: string;
    externalProvider?: string;
    externalId?: string;
    metadata?: unknown;
    actor?: string;
  }
): Promise<Task> {
  const initialState = resolveInitialTaskState(project.config, t.state);
  const key = await allocateProjectTaskKey(tx, project.id);
  const metadata = validateTaskMetadata(t.metadata);

  const task = rowToTask(await insertTaskRow(tx, {
    projectId: project.id,
    key,
    title: t.title,
    description: t.description ?? '',
    state: initialState,
    externalProvider: t.externalProvider ?? null,
    externalId: t.externalId ?? null,
    metadata,
  }));
  await recordTaskCreated(tx, {
    projectId: project.id,
    task,
    key,
    title: t.title,
    state: initialState,
    metadata,
    actor: t.actor,
  });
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
    metadata?: unknown;
    actor?: string;
  }
): Promise<Task> {
  const createInTransaction = async (tx: pg.PoolClient): Promise<Task> => {
    const project = await getProject(tx, projectIdOrSlug);
    if (!project) throw new NotFoundError(`Project '${projectIdOrSlug}' not found`);
    return doCreateTask(tx, { id: project.id, config: project.config }, input);
  };
  return inTransaction(db, createInTransaction);
}

export async function createExternalTaskForProjectIfAbsent(
  db: Db,
  projectIdOrSlug: string,
  input: {
    title: string;
    description?: string;
    state?: string;
    externalProvider: string;
    externalId: string;
    metadata?: unknown;
    actor?: string;
  }
): Promise<Task | null> {
  const createInTransaction = async (tx: pg.PoolClient): Promise<Task | null> => {
    const project = await getProject(tx, projectIdOrSlug);
    if (!project) throw new NotFoundError(`Project '${projectIdOrSlug}' not found`);
    const initialState = resolveInitialTaskState(project.config, input.state);
    const key = await allocateProjectTaskKey(tx, project.id);
    const metadata = validateTaskMetadata(input.metadata);

    const row = await insertTaskRowIfAbsent(tx, {
      projectId: project.id,
      key,
      title: input.title,
      description: input.description ?? '',
      state: initialState,
      externalProvider: input.externalProvider,
      externalId: input.externalId,
      metadata,
    });
    if (!row) return null;
    const task = rowToTask(row);
    await recordTaskCreated(tx, {
      projectId: project.id,
      task,
      key,
      title: input.title,
      state: initialState,
      metadata,
      actor: input.actor,
    });
    return task;
  };
  return inTransaction(db, createInTransaction);
}

export async function getProjectTask(db: Db, ref: ProjectTaskRef): Promise<Task | null> {
  const row = await queryProjectTaskRow(db, ref);
  return row ? rowToTask(row) : null;
}

export async function getProjectTaskDetail(
  db: Db,
  ref: ProjectTaskRef,
  input: { recentRunsLimit?: number } = {},
): Promise<ProjectTaskDetail> {
  const task = await getProjectTask(db, ref);
  if (!task) throw new NotFoundError(taskNotFoundMessage(ref));
  const [context, runs] = await Promise.all([
    getContext(db, ref),
    listRuns(db, { taskKey: ref.taskKey, projectId: ref.projectId, limit: input.recentRunsLimit ?? 5 }),
  ]);
  return { task, context, runs };
}

export async function getProjectTaskContext(db: Db, ref: ProjectTaskRef): Promise<ContextDoc[]> {
  return getContext(db, ref);
}

export async function attachProjectTaskContext(
  db: Db,
  ref: ProjectTaskRef,
  doc: { name: string; content: string; createdBy: string },
): Promise<ContextDoc> {
  return attachContext(db, ref, doc);
}

export async function listProjectTaskComments(db: Db, ref: ProjectTaskRef): Promise<Comment[]> {
  return listComments(db, ref);
}

export async function createProjectTaskRun(
  db: Db,
  ref: ProjectTaskRef,
  input: {
    workflow: string;
    workflowConfig?: unknown;
    agentProfileKey?: string;
    dedupKey?: string;
    actor?: string;
  },
): Promise<Run | null> {
  return createPendingRun(db, {
    taskRef: ref,
    workflow: input.workflow,
    workflowConfig: input.workflowConfig,
    agentProfileKey: input.agentProfileKey,
    dedupKey: input.dedupKey,
    actor: input.actor,
  });
}

export async function updateProjectTaskMetadata(
  db: Db,
  lookup: ProjectTaskRef,
  metadataInput: unknown,
  actor: string,
): Promise<Task> {
  const metadata = validateTaskMetadata(metadataInput);
  const task = await getProjectTask(db, lookup);
  if (!task) throw new NotFoundError(taskNotFoundMessage(lookup));
  const updated = rowToTask(await updateTaskMetadataRow(db, lookup, metadata));
  await appendEvent(db, {
    type: 'task.metadata_updated',
    projectId: updated.projectId,
    taskId: updated.id,
    actor,
    payload: {
      previous: task.metadata,
      metadata,
    },
  });
  return updated;
}

export async function getTaskByExternal(
  db: Db,
  provider: string,
  externalId: string,
  scope?: ExternalTaskScope
): Promise<Task | null> {
  const row = await queryTaskRowByExternal(db, provider, externalId, scope);
  return row ? rowToTask(row) : null;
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
  return (await queryTaskRowsByFilter(db, {
    ...filters,
    projectId: project.id,
  })).map(rowToTask);
}

async function projectConfig(tx: pg.PoolClient, projectId: string): Promise<WorkflowConfig> {
  const config = await queryProjectWorkflowConfig(tx, projectId);
  if (!config) throw new NotFoundError(`Project workflow not found`);
  return config;
}

type DecisionGateBlock = {
  blocked: true;
  error: InvalidTransitionError;
};

async function missingDecisionAreas(
  db: Db,
  projectId: string,
  areas: string[]
): Promise<string[]> {
  const missing: string[] = [];
  for (const area of normalizeDecisionCheckAreas(areas)) {
    const accepted = await listDesignDecisions(db, projectId, {
      area,
      status: 'accepted',
      limit: 1,
    });
    if (accepted.length === 0) missing.push(area);
  }
  return missing;
}

async function evaluateDecisionChecksForExit(
  tx: pg.PoolClient,
  input: {
    task: Task;
    from: string;
    to: string;
    actor: string;
    actions: ReturnType<typeof decisionCheckActionsForExit>;
  }
): Promise<DecisionGateBlock | null> {
  for (const action of input.actions) {
    const missingAreas = await missingDecisionAreas(tx, input.task.projectId, action.areas ?? []);
    const decision = evaluateDecisionCheck({
      action,
      from: input.from,
      to: input.to,
      missingAreas,
    });
    if (!decision) continue;

    await appendEvent(tx, {
      type: decision.eventType,
      projectId: input.task.projectId,
      taskId: input.task.id,
      actor: input.actor,
      payload: decision.payload,
    });

    if (decision.blocked) {
      return {
        blocked: true,
        error: new InvalidTransitionError(decision.errorMessage),
      };
    }
  }

  return null;
}

async function evaluatePolicyGatesForTransition(
  tx: pg.PoolClient,
  input: {
    config: WorkflowConfig;
    task: Task;
    from: string;
    to: string;
    actor: string;
  }
): Promise<DecisionGateBlock | null> {
  const decision = await evaluatePolicyGates({
    db: tx,
    config: input.config,
    task: input.task,
    from: input.from,
    to: input.to,
    actor: input.actor,
  });
  if (!decision.enabled) return null;

  await appendEvent(tx, {
    type: decision.allowed ? 'policy.allowed' : 'policy.blocked',
    projectId: input.task.projectId,
    taskId: input.task.id,
    actor: input.actor,
    payload: {
      from: input.from,
      to: input.to,
      reasons: decision.reasons,
      evidence: decision.evidence,
    },
  });

  if (decision.allowed) return null;
  return {
    blocked: true,
    error: new InvalidTransitionError(
      `Transition from '${input.from}' to '${input.to}' blocked by policy: ${decision.reasons.join(', ')}`
    ),
  };
}

async function evaluateExitRequirementsForTransition(
  tx: pg.PoolClient,
  input: {
    config: WorkflowConfig;
    task: Task;
    from: string;
    to: string;
    principal: TransitionPrincipal;
  },
): Promise<DecisionGateBlock | null> {
  const requirement = input.config.states[input.from]?.exit?.requires;
  if (requirement === undefined) return null;
  const checkedItems = requirement === 'human_approve'
    ? undefined
    : await queryCheckedChecklistItems(tx, input.task.id);
  const decision = evaluateExitRequirement({
    config: input.config,
    from: input.from,
    to: input.to,
    principal: input.principal,
    checkedChecklistItems: checkedItems,
  });
  if (!decision) return null;

  await appendEvent(tx, {
    type: decision.eventType,
    projectId: input.task.projectId,
    taskId: input.task.id,
    actor: input.principal.name,
    payload: decision.payload,
  });

  if (decision.allowed) return null;
  return {
    blocked: true,
    error: new InvalidTransitionError(
      `Transition from '${input.from}' to '${input.to}' blocked by exit requirement: ${decision.reason}`,
    ),
  };
}

async function evaluateTransitionGuards(
  tx: pg.PoolClient,
  input: {
    config: WorkflowConfig;
    task: Task;
    from: string;
    to: string;
    principal: TransitionPrincipal;
  },
): Promise<DecisionGateBlock | null> {
  const exitRequirementBlock = await evaluateExitRequirementsForTransition(tx, input);
  if (exitRequirementBlock) return exitRequirementBlock;

  const decisionGateBlock = await evaluateDecisionChecksForExit(tx, {
    task: input.task,
    from: input.from,
    to: input.to,
    actor: input.principal.name,
    actions: decisionCheckActionsForExit(input.config, input.from),
  });
  if (decisionGateBlock) return decisionGateBlock;

  return evaluatePolicyGatesForTransition(tx, {
    config: input.config,
    task: input.task,
    from: input.from,
    to: input.to,
    actor: input.principal.name,
  });
}

async function doMoveTask(
  tx: pg.PoolClient,
  lookup: ProjectTaskRef,
  to: string,
  actor: TransitionActor
): Promise<Task | DecisionGateBlock> {
  const principal = normalizeTransitionPrincipal(actor);
  const taskRow = await queryProjectTaskRow(tx, lookup, 'FOR UPDATE');
  if (!taskRow) throw new NotFoundError(taskNotFoundMessage(lookup));
  const task = rowToTask(taskRow);

  const config = await projectConfig(tx, task.projectId);

  // Validate transition
  validateDeclaredTransition(config, task.state, to);

  const from = task.state;
  const transitionGuardBlock = await evaluateTransitionGuards(tx, {
    config,
    task,
    from,
    to,
    principal,
  });
  if (transitionGuardBlock) return transitionGuardBlock;

  const movedTask = rowToTask(await moveTaskRowToState(tx, task.id, to));

  await recordStateChanged(tx, {
    before: task,
    after: movedTask,
    to,
    principal,
  });
  return movedTask;
}

async function validateClaimTransition(
  tx: pg.PoolClient,
  input: {
    config: WorkflowConfig;
    task: Task;
    to: string;
    principal: TransitionPrincipal;
  },
): Promise<void> {
  const from = input.task.state;
  validateDeclaredTransition(input.config, from, input.to);

  const transitionGuardBlock = await evaluateTransitionGuards(tx, {
    config: input.config,
    task: input.task,
    from,
    to: input.to,
    principal: input.principal,
  });
  if (transitionGuardBlock) throw transitionGuardBlock.error;
}

async function recordStateChanged(
  tx: pg.PoolClient,
  input: {
    before: Task;
    after: Task;
    to: string;
    principal: TransitionPrincipal;
    payload?: Record<string, unknown>;
    mirrorExternal?: boolean;
  },
): Promise<void> {
  const event = await appendEvent(tx, {
    type: 'task.state_changed',
    projectId: input.before.projectId,
    taskId: input.before.id,
    actor: input.principal.name,
    payload: { from: input.before.state, to: input.to, ...input.payload },
  });
  if (input.mirrorExternal !== false && shouldMirrorExternalTransition(input.before, input.principal)) {
    await enqueueWorkItemTransitionJob(tx, {
      provider: input.before.externalProvider!,
      projectId: input.before.projectId,
      taskId: input.before.id,
      fromState: input.before.state,
      toState: input.to,
      requestedBy: input.principal.name,
    });
  }
  await onStateEntered(tx, input.after, String(event.id));
}

export async function moveProjectTask(
  db: Db,
  projectIdOrSlug: string,
  key: string,
  to: string,
  actor: TransitionActor
): Promise<Task> {
  const moveInTransaction = async (tx: pg.PoolClient): Promise<Task | DecisionGateBlock> => {
    const project = await getProject(tx, projectIdOrSlug);
    if (!project) throw new NotFoundError(`Project '${projectIdOrSlug}' not found`);
    return doMoveTask(tx, { projectId: project.id, taskKey: key }, to, actor);
  };
  const result = await inTransaction(db, moveInTransaction);
  if ('blocked' in result) throw result.error;
  return result;
}

export async function checkProjectTaskChecklistItem(
  db: Db,
  lookup: ProjectTaskRef,
  item: string,
  actor: TransitionActor,
): Promise<void> {
  const principal = normalizeTransitionPrincipal(actor);
  const trimmedItem = item.trim();
  if (!trimmedItem) throw new ValidationError('checklist item is required', ['checklist item is required']);
  const task = await getProjectTask(db, lookup);
  if (!task) throw new NotFoundError(taskNotFoundMessage(lookup));
  await appendEvent(db, {
    type: 'checklist.item_checked',
    projectId: task.projectId,
    taskId: task.id,
    actor: principal.name,
    payload: {
      item: trimmedItem,
      principal,
    },
  });
}

export async function claimProjectTask(
  db: Db,
  lookup: ProjectTaskRef,
  worker: string,
  ttlSeconds?: number,
  source?: string,
  actor?: string
): Promise<Task> {
  const doClaim = async (tx: pg.PoolClient): Promise<Task> => {
    const ttl = ttlSeconds ?? 3600;
    const key = lookup.taskKey;
    const principal = normalizeTransitionPrincipal(actor ?? worker);

    const existing = await queryProjectTaskRow(tx, lookup, 'FOR UPDATE');
    if (!existing) throw new NotFoundError(taskNotFoundMessage(lookup));
    const existingTask = rowToTask(existing);

    const currentOwner = existing.claimed_by ?? 'unknown';
    const leaseAvailable = existing.claimed_by === null ||
      existing.claimed_by === worker ||
      (existing.lease_expires_at !== null && existing.lease_expires_at < new Date());
    if (!leaseAvailable) {
      throw new ClaimConflictError(
        `Task '${key}' is already claimed by '${currentOwner}'. Wait for the lease to expire or ask the owner to release it.`,
        'claim_taken',
      );
    }

    const config = await projectConfig(tx, existing.project_id);
    const claimTo = claimTransitionTarget(config, existing.state);
    if (claimTo) {
      await validateClaimTransition(tx, {
        config,
        task: existingTask,
        to: claimTo,
        principal,
      });
    }

    const claimed = rowToTask(await claimTaskRow(tx, {
      taskId: existing.id,
      state: claimTo,
      worker,
      ttlSeconds: ttl,
    }));

    if (claimTo) {
      await recordStateChanged(tx, {
        before: existingTask,
        after: claimed,
        to: claimTo,
        principal,
        payload: { reason: 'claim' },
      });
    }

    await appendEvent(tx, {
      type: 'task.claimed',
      projectId: claimed.projectId,
      taskId: claimed.id,
      actor: actor ?? worker,
      payload: { worker, ttlSeconds: ttl, ...(source ? { source } : {}) },
    });

    return claimed;
  };

  return inTransaction(db, doClaim);
}

async function claimNext(
  db: Db,
  projectId: string,
  state: string,
  worker: string,
  ttlSeconds?: number,
  source?: string,
  actor?: string,
  metadataFilter?: TaskMetadataFilter,
): Promise<Task | null> {
  const doClaimNext = async (tx: pg.PoolClient): Promise<Task | null> => {
    const ttl = ttlSeconds ?? 3600;
    const principal = normalizeTransitionPrincipal(actor ?? worker);
    const config = await projectConfig(tx, projectId);
    const claimTo = claimTransitionTarget(config, state);

    const selected = await queryClaimableTaskRow(tx, { projectId, state, metadataFilter });
    if (!selected) return null;

    const beforeClaim = rowToTask(selected);
    if (claimTo) {
      await validateClaimTransition(tx, {
        config,
        task: beforeClaim,
        to: claimTo,
        principal,
      });
    }

    const task = rowToTask(await claimTaskRow(tx, {
      taskId: beforeClaim.id,
      state: claimTo,
      worker,
      ttlSeconds: ttl,
      requireNotDeleted: false,
    }));

    if (claimTo) {
      await recordStateChanged(tx, {
        before: beforeClaim,
        after: task,
        to: claimTo,
        principal,
        payload: { reason: 'claim' },
      });
    }

    await appendEvent(tx, {
      type: 'task.claimed',
      projectId: task.projectId,
      taskId: task.id,
      actor: actor ?? worker,
      payload: { worker, ttlSeconds: ttl, ...(source ? { source } : {}) },
    });

    return task;
  };

  return inTransaction(db, doClaimNext);
}

export async function claimNextProjectTask(
  db: Db,
  projectIdOrSlug: string,
  state: string,
  worker: string,
  ttlSeconds?: number,
  source?: string,
  actor?: string,
  metadataFilter?: TaskMetadataFilter,
): Promise<Task | null> {
  const project = await getProject(db, projectIdOrSlug);
  if (!project) throw new NotFoundError(`Project '${projectIdOrSlug}' not found`);
  return claimNext(db, project.id, state, worker, ttlSeconds, source, actor, metadataFilter);
}

export async function releaseProjectTask(
  db: Db,
  lookup: ProjectTaskRef,
  worker: string,
  actor?: string
): Promise<Task> {
  const key = lookup.taskKey;
  // First confirm the task exists (for a clear NotFoundError)
  const existing = await queryProjectTaskRow(db, lookup);
  if (!existing) throw new NotFoundError(taskNotFoundMessage(lookup));

  const row = await releaseTaskRow(db, lookup, worker);
  if (!row) throw new ConflictError(`Task '${key}' is not claimed by '${worker}'`);
  const task = rowToTask(row);

  await appendEvent(db, {
    type: 'task.released',
    projectId: task.projectId,
    taskId: task.id,
    actor: actor ?? worker,
    payload: { worker },
  });

  return task;
}

async function doCompleteTask(
  tx: pg.PoolClient,
  lookup: ProjectTaskRef,
  actor: TransitionActor,
  output?: unknown
): Promise<Task> {
  const principal = normalizeTransitionPrincipal(actor);
  const taskRow = await queryProjectTaskRow(tx, lookup, 'FOR UPDATE');
  if (!taskRow) throw new NotFoundError(taskNotFoundMessage(lookup));
  const { id: taskId, project_id: projectId } = taskRow;

  const config = await projectConfig(tx, projectId);
  const doneState = config.doneState;

  const from = taskRow.state;
  const taskBeforeComplete = rowToTask(taskRow);

  // Validate transition to done_state
  validateDeclaredTransition(config, from, doneState, `done_state '${doneState}'`);

  const transitionGuardBlock = await evaluateTransitionGuards(tx, {
    config,
    task: taskBeforeComplete,
    from,
    to: doneState,
    principal,
  });
  if (transitionGuardBlock) throw transitionGuardBlock.error;

  const task = rowToTask(await completeTaskRow(tx, taskId, doneState));

  await recordStateChanged(tx, {
    before: taskBeforeComplete,
    after: task,
    to: doneState,
    principal,
    payload: { output },
    mirrorExternal: false,
  });
  return task;
}

export async function completeProjectTask(
  db: Db,
  lookup: ProjectTaskRef,
  actor: TransitionActor,
  output?: unknown
): Promise<Task> {
  return inTransaction(db, (tx) => doCompleteTask(tx, lookup, actor, output));
}

export async function markTaskExternalDeleted(
  db: Db,
  provider: string,
  externalId: string,
  actor: string,
  scope?: ExternalTaskScope
): Promise<Task | null> {
  const row = await markTaskExternalDeletedRow(db, provider, externalId, scope);
  if (!row) return null;
  const task = rowToTask(row);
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
  const row = await restoreTaskExternalRow(db, provider, externalId, scope);
  if (!row) return null;
  const task = rowToTask(row);
  await appendEvent(db, {
    type: 'task.external_restored',
    projectId: task.projectId,
    taskId: task.id,
    actor,
    payload: { provider, externalId },
  });
  return task;
}
