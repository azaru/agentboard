import type { FastifyReply } from 'fastify';
import type { Pool } from 'pg';
import {
  addTaskCommentAndQueueMirrors,
  attachTaskContextDoc,
  claimTaskWork,
  completeTaskWork,
  createTaskRun,
  getTaskContextDocs,
  getTaskDetail,
  listTaskComments,
  releaseTaskWork,
  type CapabilityAdapter,
  type CommentMirrorJob,
  type Task,
} from '@agentboard/core';
import { err, mapError } from '../errors.js';

type PresentTask = (task: Task) => object;

const identityTaskPresenter: PresentTask = (task) => task;

export async function sendTaskDetail(
  pool: Pool,
  key: string,
  reply: FastifyReply,
  presentTask: PresentTask = identityTaskPresenter,
) {
  try {
    const { task, context, runs } = await getTaskDetail(pool, { taskKey: key });
    return { ...presentTask(task), context, runs };
  } catch (e) {
    return mapError(e, reply);
  }
}

export async function sendTaskContext(pool: Pool, key: string, reply: FastifyReply) {
  try {
    const docs = await getTaskContextDocs(pool, { taskKey: key });
    return { docs };
  } catch (e) {
    return mapError(e, reply);
  }
}

export async function sendClaimTask(
  pool: Pool,
  key: string,
  body: { worker?: unknown; ttl_seconds?: unknown },
  reply: FastifyReply,
  presentTask: PresentTask = identityTaskPresenter,
) {
  if (typeof body?.worker !== 'string') return err(reply, 400, 'bad_request', 'worker is required');
  try {
    const task = await claimTaskWork(pool, {
      taskKey: key,
      worker: body.worker,
      ttlSeconds: typeof body.ttl_seconds === 'number' ? body.ttl_seconds : undefined,
    });
    return presentTask(task);
  } catch (e) {
    return mapError(e, reply);
  }
}

export async function sendReleaseTask(
  pool: Pool,
  key: string,
  body: { worker?: unknown },
  reply: FastifyReply,
  presentTask: PresentTask = identityTaskPresenter,
) {
  if (typeof body?.worker !== 'string') return err(reply, 400, 'bad_request', 'worker is required');
  try {
    return presentTask(await releaseTaskWork(pool, { taskKey: key, worker: body.worker }));
  } catch (e) {
    return mapError(e, reply);
  }
}

export async function sendCompleteTask(
  pool: Pool,
  key: string,
  body: { worker?: unknown; output?: unknown },
  defaultActor: string,
  reply: FastifyReply,
  presentTask: PresentTask = identityTaskPresenter,
) {
  const actor = typeof body?.worker === 'string' ? body.worker : defaultActor;
  try {
    return presentTask(await completeTaskWork(pool, { taskKey: key, actor, output: body?.output }));
  } catch (e) {
    return mapError(e, reply);
  }
}

export async function sendTaskComments(pool: Pool, key: string, reply: FastifyReply) {
  try {
    return await listTaskComments(pool, { taskKey: key });
  } catch (e) {
    return mapError(e, reply);
  }
}

export async function sendAddTaskComment(
  pool: Pool,
  key: string,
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
      taskKey: key,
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
  key: string,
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
      taskKey: key,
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
  key: string,
  body: { workflow?: unknown; agent_profile?: unknown; workflow_config?: unknown },
  reply: FastifyReply,
) {
  if (typeof body?.workflow !== 'string') return err(reply, 400, 'bad_request', 'workflow is required');
  try {
    const run = await createTaskRun(pool, {
      taskKey: key,
      workflow: body.workflow,
      agentProfileKey: typeof body.agent_profile === 'string' ? body.agent_profile : undefined,
      workflowConfig: body.workflow_config,
    });
    return reply.code(201).send(run);
  } catch (e) {
    return mapError(e, reply);
  }
}
