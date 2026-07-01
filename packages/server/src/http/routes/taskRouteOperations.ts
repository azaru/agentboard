import type { FastifyReply } from 'fastify';
import type { Pool } from 'pg';
import {
  TaskClaimInputSchema,
  TaskCommentInputSchema,
  TaskCompleteInputSchema,
  TaskContextDocInputSchema,
  TaskReleaseInputSchema,
  TaskRunCreateInputSchema,
} from '@agentboard/contracts';
import {
  addTaskCommentAndQueueMirrors,
  attachProjectTaskContext,
  claimProjectTask,
  completeProjectTask,
  ConflictError,
  createProjectTaskRun,
  getProjectTaskContext,
  getProjectTaskDetail,
  listProjectTaskComments,
  releaseProjectTask,
  type CommentMirrorPlanner,
  type ContextDoc,
  type ProjectTaskRef,
  type Run,
  type Task,
  type TransitionPrincipal,
} from '@agentboard/core';
import { err, mapError } from '../errors.js';
import {
  toCommentDto,
  toCommentDtos,
  toContextDocDto,
  toContextResponseDto,
  toTaskRunSummaryDto,
} from '../presenters/projectTask.js';

type PresentTask = (
  task: Task,
  detail?: {
    context?: ContextDoc[];
    runs?: Run[];
  }
) => object;

const identityTaskPresenter: PresentTask = (task) => task;

export async function sendTaskDetail(
  pool: Pool,
  ref: ProjectTaskRef,
  reply: FastifyReply,
  presentTask: PresentTask = identityTaskPresenter,
) {
  try {
    const { task, context, runs } = await getProjectTaskDetail(pool, ref, { recentRunsLimit: 5 });
    return presentTask(task, { context, runs });
  } catch (e) {
    return mapError(e, reply);
  }
}

export async function sendTaskContext(pool: Pool, ref: ProjectTaskRef, reply: FastifyReply) {
  try {
    const docs = await getProjectTaskContext(pool, ref);
    return toContextResponseDto(docs);
  } catch (e) {
    return mapError(e, reply);
  }
}

export async function sendClaimTask(
  pool: Pool,
  ref: ProjectTaskRef,
  body: unknown,
  actor: string,
  reply: FastifyReply,
  presentTask: PresentTask = identityTaskPresenter,
) {
  const parsedBody = TaskClaimInputSchema.safeParse(body ?? {});
  if (!parsedBody.success) {
    return err(reply, 400, 'bad_request', parsedBody.error.issues[0]?.message ?? 'Invalid task claim body');
  }
  try {
    const task = await claimProjectTask(
      pool,
      ref,
      parsedBody.data.worker,
      parsedBody.data.ttlSeconds,
      parsedBody.data.source,
      actor,
    );
    return presentTask(task);
  } catch (e) {
    return mapError(e, reply);
  }
}

export async function sendReleaseTask(
  pool: Pool,
  ref: ProjectTaskRef,
  body: unknown,
  actor: string,
  reply: FastifyReply,
  presentTask: PresentTask = identityTaskPresenter,
) {
  const parsedBody = TaskReleaseInputSchema.safeParse(body ?? {});
  if (!parsedBody.success) return err(reply, 400, 'bad_request', 'worker is required');
  try {
    return presentTask(await releaseProjectTask(pool, ref, parsedBody.data.worker, actor));
  } catch (e) {
    return mapError(e, reply);
  }
}

export async function sendCompleteTask(
  pool: Pool,
  ref: ProjectTaskRef,
  body: unknown,
  defaultActor: string | TransitionPrincipal,
  reply: FastifyReply,
  presentTask: PresentTask = identityTaskPresenter,
) {
  const parsedBody = TaskCompleteInputSchema.safeParse(body ?? {});
  if (!parsedBody.success) return err(reply, 400, 'bad_request', 'Invalid task completion body');
  try {
    return presentTask(await completeProjectTask(pool, ref, defaultActor, parsedBody.data.output));
  } catch (e) {
    return mapError(e, reply);
  }
}

export async function sendTaskComments(pool: Pool, ref: ProjectTaskRef, reply: FastifyReply) {
  try {
    return toCommentDtos(await listProjectTaskComments(pool, ref));
  } catch (e) {
    return mapError(e, reply);
  }
}

export async function sendAddTaskComment(
  pool: Pool,
  ref: ProjectTaskRef,
  body: unknown,
  commentPlanners: CommentMirrorPlanner[],
  reply: FastifyReply,
) {
  const parsedBody = TaskCommentInputSchema.safeParse(body ?? {});
  if (!parsedBody.success) {
    return err(reply, 400, 'bad_request', 'author and body are required');
  }
  try {
    const { comment } = await addTaskCommentAndQueueMirrors(pool, {
      ...ref,
      author: parsedBody.data.author,
      body: parsedBody.data.body,
      externalId: parsedBody.data.externalId,
      commentPlanners,
    });
    if (comment === null) return reply.code(200).send({ duplicate: true });

    return reply.code(201).send(toCommentDto(comment));
  } catch (e) {
    return mapError(e, reply);
  }
}

export async function sendAttachTaskContext(
  pool: Pool,
  ref: ProjectTaskRef,
  body: unknown,
  reply: FastifyReply,
) {
  const parsedBody = TaskContextDocInputSchema.safeParse(body ?? {});
  if (!parsedBody.success) {
    return err(reply, 400, 'bad_request', 'name, content, and createdBy are required');
  }
  try {
    const doc = await attachProjectTaskContext(pool, ref, {
      name: parsedBody.data.name,
      content: parsedBody.data.content,
      createdBy: parsedBody.data.createdBy,
    });
    return reply.code(201).send(toContextDocDto(doc));
  } catch (e) {
    return mapError(e, reply);
  }
}

export async function sendCreateTaskRun(
  pool: Pool,
  ref: ProjectTaskRef,
  body: unknown,
  reply: FastifyReply,
) {
  const parsedBody = TaskRunCreateInputSchema.safeParse(body ?? {});
  if (!parsedBody.success) return err(reply, 400, 'bad_request', 'workflow is required');
  try {
    const run = await createProjectTaskRun(pool, ref, {
      workflow: parsedBody.data.workflow,
      agentProfileKey: parsedBody.data.agentProfile,
      workflowConfig: parsedBody.data.workflowConfig,
    });
    if (run === null) throw new ConflictError('Duplicate run (dedup)');
    return reply.code(201).send(toTaskRunSummaryDto(run));
  } catch (e) {
    return mapError(e, reply);
  }
}
