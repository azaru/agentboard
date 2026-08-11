import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { ProjectCreateInputSchema } from '@agentboard/contracts';
import {
  createProjectWithIntegrations,
  deleteProject,
  getProject,
  listProjects,
} from '@agentboard/core';
import { err, mapError } from '../errors.js';
import {
  toProjectCreateResponseDto,
  toProjectDto,
} from '../presenters/project.js';
import { registerProjectIntegrationRoutes } from './projectIntegrations.js';
import type {
  AuthPreHandlerFactory,
  GetAuth,
  RequireProjectAccess,
} from './projectRouteTypes.js';
import { loadAuthorizedProject } from './projectRouteTypes.js';

export function registerProjectRoutes(
  app: FastifyInstance,
  input: {
    pool: Pool;
    auth: AuthPreHandlerFactory;
    getAuth: GetAuth;
    requireProjectAccess: RequireProjectAccess;
  }
): void {
  const { pool, auth, getAuth, requireProjectAccess } = input;

  app.post('/v1/projects', { preHandler: auth('projects:create') }, async (req, reply) => {
    const parsed = ProjectCreateInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return err(reply, 400, 'bad_request', parsed.error.issues[0]?.message ?? 'Invalid project create input');
    }

    try {
      const { project, integrations } = await createProjectWithIntegrations(pool, {
        ...parsed.data,
      });

      return reply.code(201).send(toProjectCreateResponseDto({ project, integrations }));
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.get('/v1/projects', { preHandler: auth('projects:list') }, async (req, reply) => {
    const identity = getAuth(req);
    if (identity.role !== 'admin') {
      if (identity.projectId === null) {
        return err(reply, 403, 'forbidden', 'Token is not scoped to a project');
      }
      const project = await getProject(pool, identity.projectId);
      if (!project) {
        return err(reply, 403, 'forbidden', 'Token is not scoped to an existing project');
      }
      return [toProjectDto(project)];
    }
    return (await listProjects(pool)).map(toProjectDto);
  });

  app.get('/v1/projects/:id', { preHandler: auth('projects:get') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const project = await loadAuthorizedProject(pool, id, getAuth(req), requireProjectAccess, reply);
    if (!project) return;
    return toProjectDto(project);
  });

  app.delete('/v1/projects/:id', { preHandler: auth('projects:delete') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const project = await loadAuthorizedProject(pool, id, getAuth(req), requireProjectAccess, reply);
    if (!project) return;
    const deleted = await deleteProject(pool, project.id);
    if (!deleted) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    return reply.code(204).send();
  });

  registerProjectIntegrationRoutes(app, { pool, auth, getAuth, requireProjectAccess });
}
