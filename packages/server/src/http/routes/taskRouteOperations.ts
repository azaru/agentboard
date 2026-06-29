import type { FastifyReply } from 'fastify';
import type { Pool } from 'pg';
import {
  addTaskCommentAndQueueMirrors,
  attachTaskContextDoc,
  claimProjectTaskWork,
  completeProjectTaskWork,
  createTaskRun,
  getTaskContextDocs,
  getTaskDetail,
  listTaskComments,
  releaseProjectTaskWork,
  type CapabilityAdapter,
  type CommentMirrorJob,
  type ProjectTaskRef,
  type Task,
  type TransitionPrincipal,
} from '@agentboard/core';
import { err, mapError } from '../errors.js';

type PresentTask = (task: Task) => object;

const identityTaskPresenter: PresentTask = (task) => task;

export async function sendTaskDetail(
  pool: Pool,
  ref: ProjectTaskRef,
  reply: FastifyReply,
  presentTask: PresentTask = identityTaskPresenter,
) {
  try {
    const { task, context, runs } = await getTaskDetail(pool, ref);
    return { ...presentTask(task), context, runs };
  } catch (e) {
    return mapError(e, reply);
  }
}

export async function sendTaskContext(pool: Pool, ref: ProjectTaskRef, reply: FastifyReply) {
  try {
    const docs = await getTaskContextDocs(pool, ref);
    return { docs };
  } catch (e) {
    return mapError(e, reply);
  }
}

export async function sendClaimTask(
  pool: Pool,
  ref: ProjectTaskRef,
  body: { worker?: unknown; ttl_seconds?: unknown; source?: unknown },
  actor: string,
  reply: FastifyReply,
  presentTask: PresentTask = identityTaskPresenter,
  afterClaim?: () => Promise<void>,
) {
  if (typeof body?.worker !== 'string') return err(reply, 400, 'bad_request', 'worker is required');
  try {
    const task = await claimProjectTaskWork(pool, {
      ...ref,
      worker: body.worker,
      actor,
      ttlSeconds: typeof body.ttl_seconds === 'number' ? body.ttl_seconds : undefined,
      source: typeof body.source === 'string' ? body.source : undefined,
    });
    if (afterClaim) await afterClaim();
    return presentTask(task);
  } catch (e) {
    return mapError(e, reply);
  }
}

export async function sendReleaseTask(
  pool: Pool,
  ref: ProjectTaskRef,
  body: { worker?: unknown },
  actor: string,
  reply: FastifyReply,
  presentTask: PresentTask = identityTaskPresenter,
) {
  if (typeof body?.worker !== 'string') return err(reply, 400, 'bad_request', 'worker is required');
  try {
    return presentTask(await releaseProjectTaskWork(pool, { ...ref, worker: body.worker, actor }));
  } catch (e) {
    return mapError(e, reply);
  }
}

export async function sendCompleteTask(
  pool: Pool,
  ref: ProjectTaskRef,
  body: { worker?: unknown; output?: unknown },
  defaultActor: string | TransitionPrincipal,
  reply: FastifyReply,
  presentTask: PresentTask = identityTaskPresenter,
) {
  try {
    return presentTask(await completeProjectTaskWork(pool, { ...ref, actor: defaultActor, output: body?.output }));
  } catch (e) {
    return mapError(e, reply);
  }
}

export async function sendTaskComments(pool: Pool, ref: ProjectTaskRef, reply: FastifyReply) {
  try {
    return await listTaskComments(pool, ref);
  } catch (e) {
    return mapError(e, reply);
  }
}

export async function sendAddTaskComment(
  pool: Pool,
  ref: ProjectTaskRef,
  body: { author?: unknown; body?: unknown; external_id?: unknown },
  commentAdapters: CapabilityAdapter[],
  processCommentMirrorJobRefs: (refs: CommentMirrorJob[]) => Promise<void>,
  reply: FastifyReply,
) {
  if (typeof body?.author !== 'string' || typeof body?.body !== 'string') {
    return err(reply, 400, 'bad_request', 'author and body are required');
  }
  try {
    const { comment, mirrorJobs } = await addTaskCommentAndQueueMirrors(pool, {
      ...ref,
      author: body.author,
      body: body.body,
      externalId: typeof body.external_id === 'string' ? body.external_id : undefined,
      commentAdapters,
    });
    if (comment === null) return reply.code(200).send({ duplicate: true });
    await processCommentMirrorJobRefs(mirrorJobs);

    return reply.code(201).send(comment);
  } catch (e) {
    return mapError(e, reply);
  }
}

export async function sendAttachTaskContext(
  pool: Pool,
  ref: ProjectTaskRef,
  body: { name?: unknown; content?: unknown; created_by?: unknown },
  reply: FastifyReply,
) {
  if (
    typeof body?.name !== 'string' ||
    typeof body?.content !== 'string' ||
    typeof body?.created_by !== 'string'
  ) {
    return err(reply, 400, 'bad_request', 'name, content, and created_by are required');
  }
  try {
    const doc = await attachTaskContextDoc(pool, {
      ...ref,
      name: body.name,
      content: body.content,
      createdBy: body.created_by,
    });
    return reply.code(201).send(doc);
  } catch (e) {
    return mapError(e, reply);
  }
}

export async function sendCreateTaskRun(
  pool: Pool,
  ref: ProjectTaskRef,
  body: { workflow?: unknown; agent_profile?: unknown; workflow_config?: unknown },
  reply: FastifyReply,
) {
  if (typeof body?.workflow !== 'string') return err(reply, 400, 'bad_request', 'workflow is required');
  try {
    const run = await createTaskRun(pool, {
      ...ref,
      workflow: body.workflow,
      agentProfileKey: typeof body.agent_profile === 'string' ? body.agent_profile : undefined,
      workflowConfig: body.workflow_config,
    });
    return reply.code(201).send(run);
  } catch (e) {
    return mapError(e, reply);
  }
}
