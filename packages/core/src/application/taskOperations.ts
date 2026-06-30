import type {
  Comment,
  ContextDoc,
  Db,
  Run,
  Task,
} from '../types.js';
import {
  ConflictError,
  NotFoundError,
} from '../errors.js';
import {
  attachContext,
  getContext,
} from '../context.js';
import {
  listComments,
} from '../comments.js';
import {
  claimNextProjectTask,
  claimProjectTask,
  checkProjectTaskChecklistItem,
  completeProjectTask,
  createTaskForProject,
  getProjectTask,
  listProjectTasks,
  moveProjectTask,
  releaseProjectTask,
  updateProjectTaskMetadata,
  type ProjectTaskRef,
  type TaskMetadataFilter,
  type TransitionPrincipal,
} from '../tasks.js';
import {
  createRun,
  listRuns,
} from '../runs.js';

export interface TaskDetail {
  task: Task;
  context: ContextDoc[];
  runs: Run[];
}

export async function getTaskDetail(
  db: Db,
  input: ProjectTaskRef & { runLimit?: number },
): Promise<TaskDetail> {
  const task = await getProjectTask(db, input);
  if (!task) throw new NotFoundError(`Task '${input.taskKey}' not found in project '${input.projectId}'`);
  const [context, runs] = await Promise.all([
    getContext(db, input),
    listRuns(db, { taskKey: input.taskKey, projectId: input.projectId, limit: input.runLimit ?? 5 }),
  ]);
  return { task, context, runs };
}

export async function createProjectTask(
  db: Db,
  input: {
    projectId: string;
    title: string;
    description?: string;
    state?: string;
    externalProvider?: string;
    externalId?: string;
    metadata?: unknown;
    actor?: string;
  },
): Promise<Task> {
  return createTaskForProject(db, input.projectId, {
    title: input.title,
    description: input.description,
    state: input.state,
    externalProvider: input.externalProvider,
    externalId: input.externalId,
    metadata: input.metadata,
    actor: input.actor,
  });
}

export async function listProjectTaskItems(
  db: Db,
  input: {
    projectId: string;
    state?: string;
    claimedBy?: string;
    externalProvider?: string;
    includeDeleted?: boolean;
  },
): Promise<Task[]> {
  return listProjectTasks(db, input.projectId, {
    state: input.state,
    claimedBy: input.claimedBy,
    externalProvider: input.externalProvider,
    includeDeleted: input.includeDeleted,
  });
}

export async function getTaskContextDocs(
  db: Db,
  input: ProjectTaskRef,
): Promise<ContextDoc[]> {
  return getContext(db, input);
}

export async function setTaskMetadata(
  db: Db,
  input: ProjectTaskRef & { metadata: unknown; actor: string },
): Promise<Task> {
  return updateProjectTaskMetadata(db, input, input.metadata, input.actor);
}

export async function moveTaskInProject(
  db: Db,
  input: { projectId: string; taskKey: string; to: string; actor: string | TransitionPrincipal },
): Promise<Task> {
  return moveProjectTask(db, input.projectId, input.taskKey, input.to, input.actor);
}

export async function checkTaskChecklistItem(
  db: Db,
  input: ProjectTaskRef & { item: string; actor: string | TransitionPrincipal },
): Promise<void> {
  return checkProjectTaskChecklistItem(db, input, input.item, input.actor);
}

export async function claimProjectTaskWork(
  db: Db,
  input: ProjectTaskRef & { worker: string; actor?: string; ttlSeconds?: number; source?: string },
): Promise<Task> {
  return claimProjectTask(db, input, input.worker, input.ttlSeconds, input.source, input.actor);
}

export async function claimNextTaskInProject(
  db: Db,
  input: {
    projectId: string;
    state: string;
    worker: string;
    actor?: string;
    ttlSeconds?: number;
    source?: string;
    metadataFilter?: TaskMetadataFilter;
  },
): Promise<Task | null> {
  return claimNextProjectTask(
    db,
    input.projectId,
    input.state,
    input.worker,
    input.ttlSeconds,
    input.source,
    input.actor,
    input.metadataFilter,
  );
}

export async function releaseProjectTaskWork(
  db: Db,
  input: ProjectTaskRef & { worker: string; actor?: string },
): Promise<Task> {
  return releaseProjectTask(db, input, input.worker, input.actor);
}

export async function completeProjectTaskWork(
  db: Db,
  input: ProjectTaskRef & { actor: string | TransitionPrincipal; output?: unknown },
): Promise<Task> {
  return completeProjectTask(db, input, input.actor, input.output);
}

export async function listTaskComments(
  db: Db,
  input: ProjectTaskRef,
): Promise<Comment[]> {
  return listComments(db, input);
}

export async function attachTaskContextDoc(
  db: Db,
  input: ProjectTaskRef & {
    name: string;
    content: string;
    createdBy: string;
  },
): Promise<ContextDoc> {
  return attachContext(db, input, {
    name: input.name,
    content: input.content,
    createdBy: input.createdBy,
  });
}

export async function createTaskRun(
  db: Db,
  input: ProjectTaskRef & {
    workflow: string;
    workflowConfig?: unknown;
    agentProfileKey?: string;
  },
): Promise<Run> {
  const run = await createRun(db, {
    projectId: input.projectId,
    taskKey: input.taskKey,
    workflow: input.workflow,
    workflowConfig: input.workflowConfig,
    agentProfileKey: input.agentProfileKey,
  });
  if (run === null) {
    throw new ConflictError('Duplicate run (dedup)');
  }
  return run;
}
