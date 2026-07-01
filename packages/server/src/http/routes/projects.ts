import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { ProjectCreateInputSchema } from '@agentboard/contracts';
import {
  createProjectWithIntegrations,
  deleteProject,
  getProject,
  listProjects,
  listProjectTemplates,
  type CommentMirrorPlanner,
} from '@agentboard/core';
import { err, mapError } from '../errors.js';
import {
  toProjectCreateResponseDto,
  toProjectDto,
} from '../presenters/project.js';
import { registerProjectAgentProfileRoutes } from './projectAgentProfiles.js';
import { registerProjectAuditRoutes } from './projectAudit.js';
import { registerProjectDashboardRoutes } from './projectDashboard.js';
import { registerProjectDesignDecisionRoutes } from './projectDesignDecisions.js';
import { registerProjectDocumentationRoutes } from './projectDocumentation.js';
import { registerProjectIntegrationRoutes } from './projectIntegrations.js';
import { registerProjectMemoryRoutes } from './projectMemory.js';
import { registerProjectOutboxRoutes } from './projectOutbox.js';
import { registerProjectTaskRoutes } from './projectTasks.js';
import type {
  AuthPreHandlerFactory,
  GetAuth,
  RequireProjectAccess,
} from './projectRouteTypes.js';

export function registerProjectRoutes(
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

  app.get('/v1/project-templates', { preHandler: auth('project-templates:list') }, async () =>
    listProjectTemplates()
  );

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

  app.get('/v1/projects', { preHandler: auth('projects:list') }, async () =>
    (await listProjects(pool)).map(toProjectDto)
  );

  app.get('/v1/projects/:id', { preHandler: auth('projects:get') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    return toProjectDto(project);
  });

  app.delete('/v1/projects/:id', { preHandler: auth('projects:delete') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const deleted = await deleteProject(pool, id);
    if (!deleted) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    return reply.code(204).send();
  });

  registerProjectIntegrationRoutes(app, { pool, auth });
  registerProjectTaskRoutes(app, {
    pool,
    auth,
    getAuth,
    requireProjectAccess,
    commentPlanners,
  });
  registerProjectAgentProfileRoutes(app, { pool, auth, getAuth, requireProjectAccess });
  registerProjectDocumentationRoutes(app, { pool, auth, getAuth, requireProjectAccess });
  registerProjectMemoryRoutes(app, { pool, auth, getAuth, requireProjectAccess });
  registerProjectDashboardRoutes(app, { pool, auth, getAuth, requireProjectAccess });
  registerProjectAuditRoutes(app, { pool, auth, getAuth, requireProjectAccess });
  registerProjectOutboxRoutes(app, { pool, auth, getAuth, requireProjectAccess });
  registerProjectDesignDecisionRoutes(app, {
    pool,
    auth,
    getAuth,
    requireProjectAccess,
  });
}
