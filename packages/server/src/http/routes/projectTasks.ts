import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import {
  ClaimNextTaskInputSchema,
  ClarificationThreadAnswerInputSchema,
  ListTasksFilterSchema,
  ProjectTaskCreateInputSchema,
  TaskChecklistItemInputSchema,
  TaskMetadataUpdateInputSchema,
  TaskMoveInputSchema,
  TaskVerificationInputSchema,
} from '@agentboard/contracts';
import {
  getProject,
  getClarificationThreadProjection,
  recordAttendedVerification,
  answerClarificationThread,
  updateProjectTaskMetadata,
  checkProjectTaskChecklistItem,
  claimNextProjectTask,
  createTaskForProject,
  listProjectTasks,
  moveProjectTask,
  type CommentMirrorPlanner,
} from '@agentboard/core';
import { err, mapError } from '../errors.js';
import type {
  AuthPreHandlerFactory,
  GetAuth,
  RequireProjectAccess,
} from './projectRouteTypes.js';
import {
  sendAddTaskComment,
  sendAttachTaskContext,
  sendClaimTask,
  sendCompleteTask,
  sendCreateTaskRun,
  sendReleaseTask,
  sendTaskComments,
  sendTaskContext,
  sendTaskDetail,
} from './taskRouteOperations.js';
import {
  toClarificationThreadAnswerResultDto,
  toClarificationThreadProjectionDto,
  toProjectTaskDto,
} from '../presenters/projectTask.js';
import { verifyRunVerificationTrust } from '../verificationAttestation.js';

export function registerProjectTaskRoutes(
  app: FastifyInstance,
  input: {
    pool: Pool;
    auth: AuthPreHandlerFactory;
    getAuth: GetAuth;
    requireProjectAccess: RequireProjectAccess;
    commentPlanners: CommentMirrorPlanner[];
  }
): void {
  const {
    pool,
    auth,
    getAuth,
    requireProjectAccess,
    commentPlanners,
  } = input;

  app.post('/v1/projects/:id/tasks', { preHandler: auth('projects:tasks:create') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsedBody = ProjectTaskCreateInputSchema.safeParse(req.body ?? {});
    if (!parsedBody.success) return err(reply, 400, 'bad_request', 'title is required');
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    const authInfo = getAuth(req);
    if (!requireProjectAccess(authInfo, project.id, reply)) return;
    if (parsedBody.data.metadata !== undefined && authInfo.role === 'adapter') {
      return err(reply, 403, 'forbidden', 'Adapters cannot set task metadata');
    }
    try {
      const task = await createTaskForProject(pool, project.id, {
        title: parsedBody.data.title,
        description: parsedBody.data.description,
        state: parsedBody.data.state,
        externalProvider: parsedBody.data.externalProvider,
        externalId: parsedBody.data.externalId,
        metadata: parsedBody.data.metadata,
        actor: authInfo.name,
      });
      return reply.code(201).send(toProjectTaskDto(project, task));
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.get('/v1/projects/:id/tasks', { preHandler: auth('projects:tasks:list') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsedQuery = ListTasksFilterSchema.safeParse(req.query ?? {});
    if (!parsedQuery.success) {
      return err(reply, 400, 'bad_request', 'Invalid task list query');
    }
    const query = parsedQuery.data;
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return;
    try {
      const tasks = await listProjectTasks(pool, project.id, {
        state: query.state,
        claimedBy: query.claimedBy,
        externalProvider: query.externalProvider,
        includeDeleted: query.includeDeleted,
      });
      return tasks.map(task => toProjectTaskDto(project, task));
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.get('/v1/projects/:id/tasks/:key', { preHandler: auth('projects:tasks:get') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    return sendTaskDetail(
      pool,
      { projectId: project.id, taskKey: key },
      reply,
      (task, detail) => toProjectTaskDto(project, task, detail),
    );
  });

  app.patch('/v1/projects/:id/tasks/:key/metadata', { preHandler: auth('projects:tasks:metadata:update') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const parsedBody = TaskMetadataUpdateInputSchema.safeParse(req.body ?? {});
    if (!parsedBody.success) return err(reply, 400, 'bad_request', 'Invalid task metadata body');
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    try {
      const task = await updateProjectTaskMetadata(
        pool,
        { projectId: project.id, taskKey: key },
        parsedBody.data.metadata,
        getAuth(req).name,
      );
      return reply.code(200).send(toProjectTaskDto(project, task));
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.get('/v1/projects/:id/tasks/:key/context', { preHandler: auth('projects:tasks:context:get') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    return sendTaskContext(pool, { projectId: project.id, taskKey: key }, reply);
  });

  app.get('/v1/projects/:id/tasks/:key/clarification', { preHandler: auth('projects:tasks:clarification:read') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    try {
      const projection = await getClarificationThreadProjection(pool, { projectId: project.id, taskKey: key });
      return toClarificationThreadProjectionDto(projection);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.post('/v1/projects/:id/tasks/:key/clarification/:threadId/answer', { preHandler: auth('projects:tasks:clarification:answer') }, async (req, reply) => {
    const { id, key, threadId } = req.params as { id: string; key: string; threadId: string };
    const parsedBody = ClarificationThreadAnswerInputSchema.safeParse(req.body ?? {});
    if (!parsedBody.success) return err(reply, 400, 'bad_request', 'body is required');
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    try {
      const result = await answerClarificationThread(pool, {
        projectId: project.id,
        taskKey: key,
        threadId,
        body: parsedBody.data.body,
        author: getAuth(req).name,
        externalId: parsedBody.data.externalId,
      });
      return reply.code(201).send(toClarificationThreadAnswerResultDto(result));
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.post('/v1/projects/:id/tasks/:key/move', { preHandler: auth('projects:tasks:move') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const parsedBody = TaskMoveInputSchema.safeParse(req.body ?? {});
    if (!parsedBody.success) return err(reply, 400, 'bad_request', 'to is required');
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return;
    const authInfo = getAuth(req);
    const actor = { name: authInfo.name, role: authInfo.role };
    try {
      const task = await moveProjectTask(pool, project.id, key, parsedBody.data.to, actor);
      return toProjectTaskDto(project, task);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.post('/v1/projects/:id/tasks/:key/checklist/items', { preHandler: auth('projects:tasks:checklist:check') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const parsedBody = TaskChecklistItemInputSchema.safeParse(req.body ?? {});
    if (!parsedBody.success) return err(reply, 400, 'bad_request', 'item is required');
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    const authInfo = getAuth(req);
    try {
      await checkProjectTaskChecklistItem(
        pool,
        { projectId: project.id, taskKey: key },
        parsedBody.data.item,
        { name: authInfo.name, role: authInfo.role },
      );
      return reply.code(200).send({ ok: true });
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.post('/v1/projects/:id/tasks/:key/claim', { preHandler: auth('projects:tasks:claim') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    return sendClaimTask(
      pool,
      { projectId: project.id, taskKey: key },
      req.body,
      getAuth(req).name,
      reply,
      task => toProjectTaskDto(project, task),
    );
  });

  app.post('/v1/projects/:id/tasks/:key/release', { preHandler: auth('projects:tasks:release') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    return sendReleaseTask(
      pool,
      { projectId: project.id, taskKey: key },
      req.body,
      getAuth(req).name,
      reply,
      task => toProjectTaskDto(project, task),
    );
  });

  app.post('/v1/projects/:id/tasks/:key/done', { preHandler: auth('projects:tasks:done') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    const authInfo = getAuth(req);
    return sendCompleteTask(
      pool,
      { projectId: project.id, taskKey: key },
      req.body,
      { name: authInfo.name, role: authInfo.role },
      reply,
      task => toProjectTaskDto(project, task),
    );
  });

  app.post('/v1/projects/:id/tasks/:key/verification', { preHandler: auth('projects:tasks:verify') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const parsedBody = TaskVerificationInputSchema.safeParse(req.body ?? {});
    if (!parsedBody.success) {
      return err(reply, 400, 'bad_request', 'verification.passed is required');
    }
    const verification = verifyVerificationOrReply(parsedBody.data.verification, reply);
    if (!verification) return;
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    try {
      await recordAttendedVerification(pool, {
        projectId: project.id,
        taskKey: key,
        verification,
        reportedBy: getAuth(req).name,
        branch: parsedBody.data.branch,
      });
      return reply.code(200).send({ ok: true });
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.get('/v1/projects/:id/tasks/:key/comments', { preHandler: auth('projects:tasks:comments:list') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    return sendTaskComments(pool, { projectId: project.id, taskKey: key }, reply);
  });

  app.post('/v1/projects/:id/tasks/:key/comments', { preHandler: auth('projects:tasks:comments:post') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    return sendAddTaskComment(pool, { projectId: project.id, taskKey: key }, req.body, commentPlanners, reply);
  });

  app.post('/v1/projects/:id/tasks/:key/context', { preHandler: auth('projects:tasks:context:post') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    return sendAttachTaskContext(pool, { projectId: project.id, taskKey: key }, req.body, reply);
  });

  app.post('/v1/projects/:id/tasks/:key/runs', { preHandler: auth('projects:tasks:runs:post') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    return sendCreateTaskRun(pool, { projectId: project.id, taskKey: key }, req.body, reply);
  });

  app.post('/v1/projects/:id/tasks/claim-next', { preHandler: auth('projects:tasks:claim-next') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return;
    const parsedBody = ClaimNextTaskInputSchema.safeParse(req.body ?? {});
    if (!parsedBody.success) {
      const firstPath = parsedBody.error.issues[0]?.path[0];
      if (firstPath === 'metadataFilter') {
        return err(reply, 422, 'validation_failed', 'Invalid task metadata filter');
      }
      return err(reply, 400, 'bad_request', parsedBody.error.issues[0]?.message ?? 'Invalid claim-next input');
    }
    try {
      const task = await claimNextProjectTask(
        pool,
        project.id,
        parsedBody.data.state,
        parsedBody.data.worker,
        parsedBody.data.ttlSeconds,
        parsedBody.data.source,
        getAuth(req).name,
        parsedBody.data.metadataFilter,
      );
      if (task === null) return reply.code(204).send();
      return reply.code(200).send(toProjectTaskDto(project, task));
    } catch (e) {
      return mapError(e, reply);
    }
  });

  async function requireProjectRouteAccess(
    id: string,
    req: FastifyRequest,
    reply: FastifyReply,
  ): Promise<{ id: string } | null> {
    const project = await getProject(pool, id);
    if (!project) {
      err(reply, 404, 'not_found', `Project '${id}' not found`);
      return null;
    }
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return null;
    return project;
  }
}

function verifyVerificationOrReply(
  verification: Parameters<typeof verifyRunVerificationTrust>[0],
  reply: FastifyReply,
): ReturnType<typeof verifyRunVerificationTrust> | null {
  try {
    return verifyRunVerificationTrust(verification);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    err(reply, 400, 'bad_request', msg);
    return null;
  }
}
