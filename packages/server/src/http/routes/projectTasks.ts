import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import {
  claimNextTaskInProject,
  createProjectTask,
  getTask,
  getProject,
  listProjectTaskItems,
  moveTaskInProject,
  type CapabilityAdapter,
  type CommentMirrorJob,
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
import { toProjectTaskDto } from '../presenters/projectTask.js';

export function registerProjectTaskRoutes(
  app: FastifyInstance,
  input: {
    pool: Pool;
    auth: AuthPreHandlerFactory;
    getAuth: GetAuth;
    requireProjectAccess: RequireProjectAccess;
    commentAdapters: CapabilityAdapter[];
    processCommentMirrorJobRefs: (refs: CommentMirrorJob[]) => Promise<void>;
  }
): void {
  const {
    pool,
    auth,
    getAuth,
    requireProjectAccess,
    commentAdapters,
    processCommentMirrorJobRefs,
  } = input;

  app.post('/v1/projects/:id/tasks', { preHandler: auth('projects:tasks:create') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const b = req.body as {
      title?: unknown;
      description?: unknown;
      state?: unknown;
      external_provider?: unknown;
      external_id?: unknown;
    };
    if (typeof b?.title !== 'string') return err(reply, 400, 'bad_request', 'title is required');
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return;
    try {
      const task = await createProjectTask(pool, {
        projectId: project.id,
        title: b.title,
        description: typeof b.description === 'string' ? b.description : undefined,
        state: typeof b.state === 'string' ? b.state : undefined,
        externalProvider: typeof b.external_provider === 'string' ? b.external_provider : undefined,
        externalId: typeof b.external_id === 'string' ? b.external_id : undefined,
        actor: getAuth(req).name,
      });
      return reply.code(201).send(toProjectTaskDto(project, task));
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.get('/v1/projects/:id/tasks', { preHandler: auth('projects:tasks:list') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const q = req.query as {
      state?: string;
      claimed?: string;
      external_provider?: string;
      include_deleted?: string;
    };
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return;
    try {
      const tasks = await listProjectTaskItems(pool, {
        projectId: project.id,
        state: q.state,
        claimedBy: q.claimed,
        externalProvider: q.external_provider,
        includeDeleted: q.include_deleted === 'true',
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
    if (!(await requireProjectTask(pool, project, key, reply))) return;
    return sendTaskDetail(pool, key, reply, task => toProjectTaskDto(project, task));
  });

  app.get('/v1/projects/:id/tasks/:key/context', { preHandler: auth('projects:tasks:context:get') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    if (!(await requireProjectTask(pool, project, key, reply))) return;
    return sendTaskContext(pool, key, reply);
  });

  app.post('/v1/projects/:id/tasks/:key/move', { preHandler: auth('projects:tasks:move') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const b = req.body as { to?: unknown; actor?: unknown };
    if (typeof b?.to !== 'string') return err(reply, 400, 'bad_request', 'to is required');
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return;
    const actor = typeof b.actor === 'string' ? b.actor : getAuth(req).name;
    try {
      const task = await moveTaskInProject(pool, { projectId: project.id, taskKey: key, to: b.to, actor });
      return toProjectTaskDto(project, task);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.post('/v1/projects/:id/tasks/:key/claim', { preHandler: auth('projects:tasks:claim') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const b = req.body as { worker?: unknown; ttl_seconds?: unknown };
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    if (!(await requireProjectTask(pool, project, key, reply))) return;
    return sendClaimTask(pool, key, b, reply, task => toProjectTaskDto(project, task));
  });

  app.post('/v1/projects/:id/tasks/:key/release', { preHandler: auth('projects:tasks:release') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const b = req.body as { worker?: unknown };
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    if (!(await requireProjectTask(pool, project, key, reply))) return;
    return sendReleaseTask(pool, key, b, reply, task => toProjectTaskDto(project, task));
  });

  app.post('/v1/projects/:id/tasks/:key/done', { preHandler: auth('projects:tasks:done') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const b = req.body as { worker?: unknown; output?: unknown };
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    if (!(await requireProjectTask(pool, project, key, reply))) return;
    return sendCompleteTask(pool, key, b, getAuth(req).name, reply, task => toProjectTaskDto(project, task));
  });

  app.get('/v1/projects/:id/tasks/:key/comments', { preHandler: auth('projects:tasks:comments:list') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    if (!(await requireProjectTask(pool, project, key, reply))) return;
    return sendTaskComments(pool, key, reply);
  });

  app.post('/v1/projects/:id/tasks/:key/comments', { preHandler: auth('projects:tasks:comments:post') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const b = req.body as { author?: unknown; body?: unknown; external_id?: unknown };
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    if (!(await requireProjectTask(pool, project, key, reply))) return;
    return sendAddTaskComment(pool, key, b, commentAdapters, processCommentMirrorJobRefs, reply);
  });

  app.post('/v1/projects/:id/tasks/:key/context', { preHandler: auth('projects:tasks:context:post') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const b = req.body as { name?: unknown; content?: unknown; created_by?: unknown };
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    if (!(await requireProjectTask(pool, project, key, reply))) return;
    return sendAttachTaskContext(pool, key, b, reply);
  });

  app.post('/v1/projects/:id/tasks/:key/runs', { preHandler: auth('projects:tasks:runs:post') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const b = req.body as { workflow?: unknown; agent_profile?: unknown; workflow_config?: unknown };
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    if (!(await requireProjectTask(pool, project, key, reply))) return;
    return sendCreateTaskRun(pool, key, b, reply);
  });

  app.post('/v1/projects/:id/tasks/claim-next', { preHandler: auth('projects:tasks:claim-next') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const b = req.body as { state?: unknown; worker?: unknown; ttl_seconds?: unknown };
    if (typeof b?.state !== 'string' || typeof b?.worker !== 'string') {
      return err(reply, 400, 'bad_request', 'state and worker are required');
    }
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return;
    try {
      const task = await claimNextTaskInProject(pool, {
        projectId: project.id,
        state: b.state,
        worker: b.worker,
        ttlSeconds: typeof b.ttl_seconds === 'number' ? b.ttl_seconds : undefined,
      });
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

async function requireProjectTask(
  pool: Pool,
  project: { id: string },
  key: string,
  reply: FastifyReply,
): Promise<boolean> {
  const task = await getTask(pool, key);
  if (!task || task.projectId !== project.id) {
    err(reply, 404, 'not_found', `Task '${key}' not found in project '${project.id}'`);
    return false;
  }
  return true;
}
