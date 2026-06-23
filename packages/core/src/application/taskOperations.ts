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
  claimTask,
  completeTask,
  createTaskForProject,
  getTask,
  listProjectTasks,
  moveProjectTask,
  releaseTask,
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
  input: { taskKey: string; runLimit?: number },
): Promise<TaskDetail> {
  const task = await getTask(db, input.taskKey);
  if (!task) throw new NotFoundError(`Task '${input.taskKey}' not found`);
  const [context, runs] = await Promise.all([
    getContext(db, input.taskKey),
    listRuns(db, { taskKey: input.taskKey, limit: input.runLimit ?? 5 }),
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
    actor?: string;
  },
): Promise<Task> {
  return createTaskForProject(db, input.projectId, {
    title: input.title,
    description: input.description,
    state: input.state,
    externalProvider: input.externalProvider,
    externalId: input.externalId,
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
  input: { taskKey: string },
): Promise<ContextDoc[]> {
  return getContext(db, input.taskKey);
}

export async function moveTaskInProject(
  db: Db,
  input: { projectId: string; taskKey: string; to: string; actor: string },
): Promise<Task> {
  return moveProjectTask(db, input.projectId, input.taskKey, input.to, input.actor);
}

export async function claimTaskWork(
  db: Db,
  input: { taskKey: string; worker: string; ttlSeconds?: number },
): Promise<Task> {
  return claimTask(db, input.taskKey, input.worker, input.ttlSeconds);
}

export async function claimNextTaskInProject(
  db: Db,
  input: { projectId: string; state: string; worker: string; ttlSeconds?: number },
): Promise<Task | null> {
  return claimNextProjectTask(db, input.projectId, input.state, input.worker, input.ttlSeconds);
}

export async function releaseTaskWork(
  db: Db,
  input: { taskKey: string; worker: string },
): Promise<Task> {
  return releaseTask(db, input.taskKey, input.worker);
}

export async function completeTaskWork(
  db: Db,
  input: { taskKey: string; actor: string; output?: unknown },
): Promise<Task> {
  return completeTask(db, input.taskKey, input.actor, input.output);
}

export async function listTaskComments(
  db: Db,
  input: { taskKey: string },
): Promise<Comment[]> {
  return listComments(db, input.taskKey);
}

export async function attachTaskContextDoc(
  db: Db,
  input: {
    taskKey: string;
    name: string;
    content: string;
    createdBy: string;
  },
): Promise<ContextDoc> {
  return attachContext(db, input.taskKey, {
    name: input.name,
    content: input.content,
    createdBy: input.createdBy,
  });
}

export async function createTaskRun(
  db: Db,
  input: {
    taskKey: string;
    workflow: string;
    workflowConfig?: unknown;
    agentProfileKey?: string;
  },
): Promise<Run> {
  const run = await createRun(db, {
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
