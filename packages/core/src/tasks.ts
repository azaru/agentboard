import type pg from 'pg';
import type { Db, Task } from './types.js';
import type { WorkflowAction, WorkflowConfig } from './config.js';
import { NotFoundError, ClaimConflictError, ConflictError, InvalidTransitionError, ValidationError } from './errors.js';
import { appendEvent } from './events.js';
import { allowedTransitions } from './config.js';
import { onStateEntered } from './policy.js';
import { withTransaction } from './db.js';
import { getProject } from './projects.js';
import { listDesignDecisions } from './designDecisions.js';
import { enqueueSemanticMemoryIndexJob } from './semanticMemory.js';
import { evaluatePolicyGates } from './policyGates.js';
import { enqueueWorkItemTransitionJob } from './workItemTransitionJobs.js';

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

export interface ProjectTaskRef {
  projectId: string;
  taskKey: string;
}

export interface TransitionPrincipal {
  name: string;
  role?: string;
}

export interface TaskMetadataAutomationSource {
  provider: string;
  kind: string;
  value: string;
}

export interface TaskMetadataAutomation {
  autoImplement: true;
  source: TaskMetadataAutomationSource;
}

export type TaskMetadata = Record<string, unknown> & {
  automation?: TaskMetadataAutomation;
};

export interface TaskMetadataFilter {
  automation: {
    autoImplement: true;
  };
}

type TransitionActor = string | TransitionPrincipal;

const TASK_METADATA_ALLOWED_KEYS = new Set(['runnerRepo', 'repo', 'repository', 'taskType', 'components', 'automation']);
const TASK_METADATA_MAX_BYTES = 4096;
const TASK_METADATA_STRING_MAX_LENGTH = 120;
const TASK_METADATA_COMPONENTS_MAX_ITEMS = 50;

function normalizeTransitionPrincipal(actor: TransitionActor): TransitionPrincipal {
  return typeof actor === 'string' ? { name: actor } : actor;
}

function isAutomationPrincipal(principal: TransitionPrincipal): boolean {
  const role = principal.role?.trim().toLowerCase();
  const name = principal.name.trim().toLowerCase();
  return role === 'adapter' ||
    name === '' ||
    name === 'system' ||
    name === 'runner' ||
    name.startsWith('worker') ||
    name.startsWith('runner-') ||
    name.endsWith('-adapter') ||
    name.endsWith('-worker');
}

function shouldMirrorExternalTransition(task: Task, principal: TransitionPrincipal): boolean {
  if (!task.externalProvider || !task.externalId) return false;
  const actor = principal.name.trim().toLowerCase();
  const provider = task.externalProvider.trim().toLowerCase();
  return actor !== provider &&
    actor !== `${provider}-adapter` &&
    actor !== `${provider}-sync`;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function normalizeMetadataString(
  value: unknown,
  path: string,
  errors: string[],
): string | null {
  if (typeof value !== 'string' || !value.trim()) {
    errors.push(`${path} must be a non-empty string`);
    return null;
  }
  const trimmed = value.trim();
  if (trimmed.length > TASK_METADATA_STRING_MAX_LENGTH) {
    errors.push(`${path} must be at most ${TASK_METADATA_STRING_MAX_LENGTH} characters`);
    return null;
  }
  return trimmed;
}

function validateAutomationMetadata(rawValue: unknown, errors: string[]): TaskMetadataAutomation | null {
  const automation = asRecord(rawValue);
  if (!automation) {
    errors.push('metadata.automation must be an object');
    return null;
  }
  if (automation['autoImplement'] !== true) {
    errors.push('metadata.automation.autoImplement must be true');
  }
  const source = asRecord(automation['source']);
  if (!source) {
    errors.push('metadata.automation.source must be an object');
    return null;
  }
  const provider = normalizeMetadataString(source['provider'], 'metadata.automation.source.provider', errors);
  const kind = normalizeMetadataString(source['kind'], 'metadata.automation.source.kind', errors);
  const value = normalizeMetadataString(source['value'], 'metadata.automation.source.value', errors);
  const allowedSourceKeys = new Set(['provider', 'kind', 'value']);
  for (const key of Object.keys(source)) {
    if (!allowedSourceKeys.has(key)) {
      errors.push(`metadata.automation.source.${key} is not an allowed key`);
    }
  }
  const allowedAutomationKeys = new Set(['autoImplement', 'source']);
  for (const key of Object.keys(automation)) {
    if (!allowedAutomationKeys.has(key)) {
      errors.push(`metadata.automation.${key} is not an allowed key`);
    }
  }
  if (automation['autoImplement'] !== true || !provider || !kind || !value) return null;
  return {
    autoImplement: true,
    source: { provider, kind, value },
  };
}

function metadataFilterClause(filter: TaskMetadataFilter | undefined): string {
  if (!filter) return '';
  const errors: string[] = [];
  const keys = Object.keys(filter);
  for (const key of keys) {
    if (key !== 'automation') errors.push(`metadata_filter.${key} is not an allowed key`);
  }
  if (filter.automation !== undefined) {
    const automation = filter.automation;
    if (!asRecord(automation)) {
      errors.push('metadata_filter.automation must be an object');
    } else {
      for (const key of Object.keys(automation)) {
        if (key !== 'autoImplement') errors.push(`metadata_filter.automation.${key} is not an allowed key`);
      }
      if (automation.autoImplement !== true) {
        errors.push('metadata_filter.automation.autoImplement must be true');
      }
    }
  }
  if (errors.length > 0) {
    throw new ValidationError('Invalid task metadata filter', errors);
  }
  if (filter.automation?.autoImplement === true) {
    return " AND metadata @> '{\"automation\":{\"autoImplement\":true}}'::jsonb";
  }
  return '';
}

export function validateTaskMetadata(value: unknown): TaskMetadata {
  if (value === undefined) return {};
  const record = asRecord(value);
  if (!record) throw new ValidationError('metadata must be an object', ['metadata must be an object']);

  const errors: string[] = [];
  const metadata: TaskMetadata = {};
  for (const [key, rawValue] of Object.entries(record)) {
    if (!TASK_METADATA_ALLOWED_KEYS.has(key)) {
      errors.push(`metadata.${key} is not an allowed key`);
      continue;
    }
    if (key === 'automation') {
      const automation = validateAutomationMetadata(rawValue, errors);
      if (automation) metadata.automation = automation;
      continue;
    }
    if (key === 'components') {
      if (!Array.isArray(rawValue)) {
        errors.push('metadata.components must be an array of strings');
        continue;
      }
      if (rawValue.length > TASK_METADATA_COMPONENTS_MAX_ITEMS) {
        errors.push(`metadata.components must have at most ${TASK_METADATA_COMPONENTS_MAX_ITEMS} items`);
      }
      const components = rawValue
        .map(item => typeof item === 'string' ? item.trim() : item)
        .filter((item): item is string => typeof item === 'string' && item.length > 0);
      if (components.length !== rawValue.length) {
        errors.push('metadata.components must contain only non-empty strings');
      }
      if (components.some(item => item.length > TASK_METADATA_STRING_MAX_LENGTH)) {
        errors.push(`metadata.components items must be at most ${TASK_METADATA_STRING_MAX_LENGTH} characters`);
      }
      metadata.components = [...new Set(components)];
      continue;
    }

    if (typeof rawValue !== 'string' || !rawValue.trim()) {
      errors.push(`metadata.${key} must be a non-empty string`);
      continue;
    }
    const trimmed = rawValue.trim();
    if (trimmed.length > TASK_METADATA_STRING_MAX_LENGTH) {
      errors.push(`metadata.${key} must be at most ${TASK_METADATA_STRING_MAX_LENGTH} characters`);
      continue;
    }
    metadata[key] = trimmed;
  }

  const byteLength = Buffer.byteLength(JSON.stringify(metadata), 'utf8');
  if (byteLength > TASK_METADATA_MAX_BYTES) {
    errors.push(`metadata must be at most ${TASK_METADATA_MAX_BYTES} bytes`);
  }
  if (errors.length > 0) throw new ValidationError('Invalid task metadata', errors);
  return metadata;
}

function rowToTask(row: TaskRow): Task {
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

function taskNotFoundMessage(value: ProjectTaskRef): string {
  return `Task '${value.taskKey}' not found in project '${value.projectId}'`;
}

async function queryProjectTaskRows(
  db: Db,
  lookup: ProjectTaskRef,
  suffix = ''
): Promise<TaskRow[]> {
  const res = await db.query<TaskRow>(
    `SELECT * FROM tasks WHERE project_id = $1 AND key = $2 ${suffix}`,
    [lookup.projectId, lookup.taskKey]
  );
  return res.rows;
}

async function queryProjectTaskRow(
  db: Db,
  lookup: ProjectTaskRef,
  suffix = ''
): Promise<TaskRow | null> {
  const rows = await queryProjectTaskRows(db, lookup, suffix);
  return rows[0] ?? null;
}

// Allocate next task key within a transaction
async function allocateKey(tx: pg.PoolClient, projectId: string): Promise<string> {
  const res = await tx.query<{ next_task_seq: number }>(
    `UPDATE project_workflow SET next_task_seq = next_task_seq + 1, updated_at = now()
     WHERE project_id = $1 RETURNING next_task_seq`,
    [projectId]
  );
  const seq = res.rows[0]!.next_task_seq;
  return String(seq);
}

async function doCreateTask(
  tx: pg.PoolClient,
  project: { id: string; slug: string; config: WorkflowConfig },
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
  const initialState = t.state ?? project.config.initialState;
  if (!project.config.states[initialState]) {
    throw new ValidationError(
      `State '${initialState}' is not declared in project config`,
      [`State '${initialState}' is not declared in project config`]
    );
  }
  const key = await allocateKey(tx, project.id);
  const metadata = validateTaskMetadata(t.metadata);

  const taskRes = await tx.query<TaskRow>(
    `INSERT INTO tasks (project_id, key, title, description, state, external_provider, external_id, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING *`,
    [project.id, key, t.title, t.description ?? '', initialState,
     t.externalProvider ?? null, t.externalId ?? null, JSON.stringify(metadata)]
  );
  const task = rowToTask(taskRes.rows[0]!);
  await enqueueSemanticMemoryIndexJob({
    db: tx,
    projectId: project.id,
    sourceType: 'task',
    sourceId: task.id,
    reason: 'task.created',
  });

  const event = await appendEvent(tx, {
    type: 'task.created',
    projectId: project.id,
    taskId: task.id,
    actor: t.actor ?? 'system',
    payload: { key, title: t.title, state: initialState, metadata },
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
    metadata?: unknown;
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
    const initialState = input.state ?? project.config.initialState;
    if (!project.config.states[initialState]) {
      throw new ValidationError(
        `State '${initialState}' is not declared in project config`,
        [`State '${initialState}' is not declared in project config`]
      );
    }
    const key = await allocateKey(tx, project.id);
    const metadata = validateTaskMetadata(input.metadata);

    const taskRes = await tx.query<TaskRow>(
      `INSERT INTO tasks (project_id, key, title, description, state, external_provider, external_id, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT DO NOTHING
       RETURNING *`,
      [
        project.id,
        key,
        input.title,
        input.description ?? '',
        initialState,
        input.externalProvider,
        input.externalId,
        JSON.stringify(metadata),
      ],
    );
    const row = taskRes.rows[0];
    if (!row) return null;
    const task = rowToTask(row);
    await enqueueSemanticMemoryIndexJob({
      db: tx,
      projectId: project.id,
      sourceType: 'task',
      sourceId: task.id,
      reason: 'task.created',
    });

    const event = await appendEvent(tx, {
      type: 'task.created',
      projectId: project.id,
      taskId: task.id,
      actor: input.actor ?? 'system',
      payload: { key, title: input.title, state: initialState, metadata },
    });

    await onStateEntered(tx, task, String(event.id));
    return task;
  };
  if ('totalCount' in db) {
    return withTransaction(db as pg.Pool, createInTransaction);
  }
  return createInTransaction(db as pg.PoolClient);
}

export async function getProjectTask(db: Db, ref: ProjectTaskRef): Promise<Task | null> {
  const row = await queryProjectTaskRow(db, ref);
  return row ? rowToTask(row) : null;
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
  const res = await db.query<TaskRow>(
    `UPDATE tasks
     SET metadata = $1, updated_at = now()
     WHERE project_id = $2 AND key = $3
     RETURNING *`,
    [JSON.stringify(metadata), lookup.projectId, lookup.taskKey],
  );
  const updated = rowToTask(res.rows[0]!);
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
): Promise<WorkflowConfig> {
  const res = await tx.query<{ config: WorkflowConfig }>(
    'SELECT config FROM project_workflow WHERE project_id = $1',
    [projectId]
  );
  if (res.rows.length === 0) throw new NotFoundError(`Project workflow not found`);
  return res.rows[0]!.config;
}

type DecisionCheckAction = Extract<WorkflowAction, { type: 'decision.check' }>;

type DecisionGateBlock = {
  blocked: true;
  error: InvalidTransitionError;
};

function decisionCheckActionsForExit(config: WorkflowConfig, state: string): DecisionCheckAction[] {
  const stateConfig = config.states[state];
  return [
    ...(stateConfig?.onEnter?.actions ?? []),
    ...(stateConfig?.onRunFinished?.actions ?? []),
  ].filter((action): action is DecisionCheckAction => action.type === 'decision.check');
}

async function missingDecisionAreas(
  db: Db,
  projectId: string,
  areas: string[]
): Promise<string[]> {
  const missing: string[] = [];
  for (const area of [...new Set(areas.map(value => value.trim()).filter(Boolean))]) {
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
    actions: DecisionCheckAction[];
  }
): Promise<DecisionGateBlock | null> {
  for (const action of input.actions) {
    const missingAreas = await missingDecisionAreas(tx, input.task.projectId, action.areas ?? []);
    if (missingAreas.length === 0) continue;

    const mode = action.mode ?? 'warn';
    const payload = {
      mode,
      from: input.from,
      to: input.to,
      missingAreas,
      area: missingAreas[0],
      reason: 'No accepted design decision covers required areas',
    };
    await appendEvent(tx, {
      type: mode === 'block' ? 'decision.check_blocked' : 'decision.check_warning',
      projectId: input.task.projectId,
      taskId: input.task.id,
      actor: input.actor,
      payload,
    });

    if (mode === 'block') {
      return {
        blocked: true,
        error: new InvalidTransitionError(
          `Transition from '${input.from}' to '${input.to}' blocked by decision.check: missing accepted ADRs for ${missingAreas.join(', ')}`
        ),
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

async function checkedChecklistItems(
  tx: pg.PoolClient,
  taskId: string,
): Promise<Set<string>> {
  const res = await tx.query<{ item: string }>(
    `SELECT DISTINCT payload->>'item' AS item
     FROM events
     WHERE task_id = $1
       AND type = 'checklist.item_checked'
       AND payload->>'item' IS NOT NULL`,
    [taskId],
  );
  return new Set(res.rows.map(row => row.item));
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

  let allowed = true;
  let reason: string | null = null;
  let evidence: Record<string, unknown> = {};

  if (requirement === 'human_approve') {
    allowed = !isAutomationPrincipal(input.principal);
    if (!allowed) reason = 'human_approval_required';
    evidence = {
      requirement: 'human_approve',
      principal: input.principal,
    };
  } else {
    const requiredItems = requirement.checklist;
    const checked = await checkedChecklistItems(tx, input.task.id);
    const missingItems = requiredItems.filter(item => !checked.has(item));
    allowed = missingItems.length === 0;
    if (!allowed) reason = 'checklist_incomplete';
    evidence = {
      requirement: 'checklist',
      requiredItems,
      checkedItems: [...checked],
      missingItems,
      principal: input.principal,
    };
  }

  await appendEvent(tx, {
    type: allowed ? 'exit.requirement_allowed' : 'exit.requirement_blocked',
    projectId: input.task.projectId,
    taskId: input.task.id,
    actor: input.principal.name,
    payload: {
      from: input.from,
      to: input.to,
      reason,
      ...evidence,
    },
  });

  if (allowed) return null;
  return {
    blocked: true,
    error: new InvalidTransitionError(
      `Transition from '${input.from}' to '${input.to}' blocked by exit requirement: ${reason}`
    ),
  };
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
  const exitRequirementBlock = await evaluateExitRequirementsForTransition(tx, {
    config,
    task,
    from,
    to,
    principal,
  });
  if (exitRequirementBlock) return exitRequirementBlock;
  const decisionGateBlock = await evaluateDecisionChecksForExit(tx, {
    task,
    from,
    to,
    actor: principal.name,
    actions: decisionCheckActionsForExit(config, from),
  });
  if (decisionGateBlock) return decisionGateBlock;
  const policyGateBlock = await evaluatePolicyGatesForTransition(tx, {
    config,
    task,
    from,
    to,
    actor: principal.name,
  });
  if (policyGateBlock) return policyGateBlock;

  const updated = await tx.query<TaskRow>(
    `UPDATE tasks SET state = $1, updated_at = now() WHERE id = $2 RETURNING *`,
    [to, task.id]
  );
  const movedTask = rowToTask(updated.rows[0]!);

  const event = await appendEvent(tx, {
    type: 'task.state_changed',
    projectId: task.projectId,
    taskId: task.id,
    actor: principal.name,
    payload: { from, to },
  });
  if (shouldMirrorExternalTransition(task, principal)) {
    await enqueueWorkItemTransitionJob(tx, {
      provider: task.externalProvider!,
      projectId: task.projectId,
      taskId: task.id,
      fromState: from,
      toState: to,
      requestedBy: principal.name,
    });
  }

  // Trigger policy
  await onStateEntered(tx, movedTask, String(event.id));

  return movedTask;
}

function claimTransitionTarget(config: WorkflowConfig, state: string): string | null {
  const onEnter = config.states[state]?.onEnter;
  if (onEnter?.mode !== 'queue') return null;
  return typeof onEnter.claimTo === 'string' && onEnter.claimTo.trim().length > 0
    ? onEnter.claimTo
    : null;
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
  const allowed = allowedTransitions(input.config, from);
  if (allowed !== 'any' && !allowed.includes(input.to)) {
    throw new InvalidTransitionError(
      `Transition from '${from}' to '${input.to}' is not allowed`
    );
  }
  if (!input.config.states[input.to]) {
    throw new InvalidTransitionError(`State '${input.to}' is not declared in project config`);
  }

  const exitRequirementBlock = await evaluateExitRequirementsForTransition(tx, {
    config: input.config,
    task: input.task,
    from,
    to: input.to,
    principal: input.principal,
  });
  if (exitRequirementBlock) throw exitRequirementBlock.error;
  const decisionGateBlock = await evaluateDecisionChecksForExit(tx, {
    task: input.task,
    from,
    to: input.to,
    actor: input.principal.name,
    actions: decisionCheckActionsForExit(input.config, from),
  });
  if (decisionGateBlock) throw decisionGateBlock.error;
  const policyGateBlock = await evaluatePolicyGatesForTransition(tx, {
    config: input.config,
    task: input.task,
    from,
    to: input.to,
    actor: input.principal.name,
  });
  if (policyGateBlock) throw policyGateBlock.error;
}

async function recordClaimTransition(
  tx: pg.PoolClient,
  input: {
    before: Task;
    after: Task;
    to: string;
    principal: TransitionPrincipal;
  },
): Promise<void> {
  const event = await appendEvent(tx, {
    type: 'task.state_changed',
    projectId: input.before.projectId,
    taskId: input.before.id,
    actor: input.principal.name,
    payload: { from: input.before.state, to: input.to, reason: 'claim' },
  });
  if (shouldMirrorExternalTransition(input.before, input.principal)) {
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
  let result: Task | DecisionGateBlock;
  if ('totalCount' in db) {
    result = await withTransaction(db as pg.Pool, moveInTransaction);
  } else {
    result = await moveInTransaction(db as pg.PoolClient);
  }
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

    const updated = await tx.query<TaskRow>(
      `UPDATE tasks
       SET state = COALESCE($1, state),
           claimed_by = $2,
           lease_expires_at = now() + ($3::int * interval '1 second'),
           updated_at = now()
       WHERE id = $4
         AND external_deleted_at IS NULL
       RETURNING *`,
      [claimTo, worker, ttl, existing.id],
    );
    const claimed = rowToTask(updated.rows[0]!);

    if (claimTo) {
      await recordClaimTransition(tx, {
        before: existingTask,
        after: claimed,
        to: claimTo,
        principal,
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

  return 'totalCount' in db
    ? withTransaction(db as pg.Pool, doClaim)
    : doClaim(db as pg.PoolClient);
}

export async function claimNext(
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
    const metadataClause = metadataFilterClause(metadataFilter);

    const selected = await tx.query<TaskRow>(
      `SELECT * FROM tasks
       WHERE project_id = $1 AND state = $2
         AND external_deleted_at IS NULL
         AND (claimed_by IS NULL OR lease_expires_at < now())
         ${metadataClause}
       ORDER BY created_at
       FOR UPDATE SKIP LOCKED
       LIMIT 1`,
      [projectId, state],
    );
    if (selected.rows.length === 0) return null;

    const beforeClaim = rowToTask(selected.rows[0]!);
    if (claimTo) {
      await validateClaimTransition(tx, {
        config,
        task: beforeClaim,
        to: claimTo,
        principal,
      });
    }

    const res = await tx.query<TaskRow>(
      `UPDATE tasks
       SET state = COALESCE($1, state),
           claimed_by = $2,
           lease_expires_at = now() + ($3::int * interval '1 second'),
           updated_at = now()
       WHERE id = $4
       RETURNING *`,
      [claimTo, worker, ttl, beforeClaim.id],
    );
    const task = rowToTask(res.rows[0]!);

    if (claimTo) {
      await recordClaimTransition(tx, {
        before: beforeClaim,
        after: task,
        to: claimTo,
        principal,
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

  return 'totalCount' in db
    ? withTransaction(db as pg.Pool, doClaimNext)
    : doClaimNext(db as pg.PoolClient);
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

  const res = await db.query<TaskRow>(
    `UPDATE tasks
     SET claimed_by = NULL, lease_expires_at = NULL, updated_at = now()
     WHERE project_id = $1
       AND key = $2
       AND (claimed_by = $3 OR claimed_by IS NULL)
     RETURNING *`,
    [lookup.projectId, lookup.taskKey, worker]
  );
  if (res.rows.length === 0) throw new ConflictError(`Task '${key}' is not claimed by '${worker}'`);
  const task = rowToTask(res.rows[0]!);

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
  const allowed = allowedTransitions(config, from);
  if (allowed !== 'any' && !allowed.includes(doneState)) {
    throw new InvalidTransitionError(
      `Transition from '${from}' to done_state '${doneState}' is not allowed`
    );
  }
  if (!config.states[doneState]) {
    throw new InvalidTransitionError(`State '${doneState}' is not declared in project config`);
  }

  const exitRequirementBlock = await evaluateExitRequirementsForTransition(tx, {
    config,
    task: taskBeforeComplete,
    from,
    to: doneState,
    principal,
  });
  if (exitRequirementBlock) throw exitRequirementBlock.error;
  const decisionGateBlock = await evaluateDecisionChecksForExit(tx, {
    task: taskBeforeComplete,
    from,
    to: doneState,
    actor: principal.name,
    actions: decisionCheckActionsForExit(config, from),
  });
  if (decisionGateBlock) throw decisionGateBlock.error;
  const policyGateBlock = await evaluatePolicyGatesForTransition(tx, {
    config,
    task: taskBeforeComplete,
    from,
    to: doneState,
    actor: principal.name,
  });
  if (policyGateBlock) throw policyGateBlock.error;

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
    actor: principal.name,
    payload: { from, to: doneState, output },
  });

  await onStateEntered(tx, task, String(event.id));

  return task;
}

export async function completeProjectTask(
  db: Db,
  lookup: ProjectTaskRef,
  actor: TransitionActor,
  output?: unknown
): Promise<Task> {
  if ('totalCount' in db) {
    return withTransaction(db as pg.Pool, (tx) => doCompleteTask(tx, lookup, actor, output));
  }
  return doCompleteTask(db as pg.PoolClient, lookup, actor, output);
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
