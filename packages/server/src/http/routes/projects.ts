import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import {
  createProjectWithIntegrations,
  deleteProject,
  getProject,
  listProjects,
  listProjectTemplates,
  ValidationError,
  type CapabilityAdapter,
  type CommentMirrorJob,
} from '@agentboard/core';
import { err, mapError } from '../errors.js';
import { asRecord, parseCredentials } from '../parsers.js';
import { toProjectDto } from '../presenters/project.js';
import { registerProjectAdoptionRoutes } from './projectAdoption.js';
import { registerProjectAgentProfileRoutes } from './projectAgentProfiles.js';
import { registerProjectAuditRoutes } from './projectAudit.js';
import { registerProjectDashboardRoutes } from './projectDashboard.js';
import { registerProjectDesignDecisionRoutes } from './projectDesignDecisions.js';
import { registerProjectDocumentationRoutes } from './projectDocumentation.js';
import { registerProjectIntegrationRoutes } from './projectIntegrations.js';
import { registerProjectMemoryRoutes } from './projectMemory.js';
import { registerProjectMetricsRoutes } from './projectMetrics.js';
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
    commentAdapters: CapabilityAdapter[];
    processCommentMirrorJobRefs: (refs: CommentMirrorJob[]) => Promise<void>;
    processDueWorkItemTransitionJobs: () => Promise<void>;
  }
): void {
  const {
    pool,
    auth,
    getAuth,
    requireProjectAccess,
    commentAdapters,
    processCommentMirrorJobRefs,
    processDueWorkItemTransitionJobs,
  } = input;

  app.get('/v1/project-templates', { preHandler: auth('project-templates:list') }, async () =>
    listProjectTemplates()
  );

  app.post('/v1/projects', { preHandler: auth('projects:create') }, async (req, reply) => {
    const body = req.body as {
      name?: unknown;
      slug?: unknown;
      templateKey?: unknown;
      integrations?: unknown;
    };
    if (typeof body?.name !== 'string') return err(reply, 400, 'bad_request', 'name is required');

    try {
      const parsedIntegrations = Array.isArray(body.integrations)
        ? body.integrations.map((item) => {
            const integration = item as {
              provider?: unknown;
              name?: unknown;
              config?: unknown;
              credentialsRef?: unknown;
              credentials?: unknown;
              enabled?: unknown;
            };
            if (typeof integration.provider !== 'string') {
              throw new ValidationError('integration provider is required', ['integration provider is required']);
            }
            return {
              provider: integration.provider,
              name: typeof integration.name === 'string' ? integration.name : undefined,
              config: asRecord(integration.config),
              credentialsRef: typeof integration.credentialsRef === 'string' ? integration.credentialsRef : undefined,
              credentials: parseCredentials(integration) ?? undefined,
              enabled: typeof integration.enabled === 'boolean' ? integration.enabled : undefined,
            };
          })
        : [];

      const { project, integrations } = await createProjectWithIntegrations(pool, {
        name: body.name as string,
        slug: typeof body.slug === 'string' ? body.slug : undefined,
        templateKey: typeof body.templateKey === 'string' ? body.templateKey : undefined,
        integrations: parsedIntegrations,
      });

      return reply.code(201).send({ project: toProjectDto(project), integrations });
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

  registerProjectIntegrationRoutes(app, { pool, auth, getAuth });
  registerProjectTaskRoutes(app, {
    pool,
    auth,
    getAuth,
    requireProjectAccess,
    commentAdapters,
    processCommentMirrorJobRefs,
    processDueWorkItemTransitionJobs,
  });
  registerProjectAgentProfileRoutes(app, { pool, auth, getAuth, requireProjectAccess });
  registerProjectDocumentationRoutes(app, { pool, auth, getAuth, requireProjectAccess });
  registerProjectMemoryRoutes(app, { pool, auth, getAuth, requireProjectAccess });
  registerProjectMetricsRoutes(app, { pool, auth, getAuth, requireProjectAccess });
  registerProjectDashboardRoutes(app, { pool, auth, getAuth, requireProjectAccess });
  registerProjectAdoptionRoutes(app, { pool, auth, getAuth, requireProjectAccess });
  registerProjectAuditRoutes(app, { pool, auth, getAuth, requireProjectAccess });
  registerProjectOutboxRoutes(app, { pool, auth, getAuth, requireProjectAccess });
  registerProjectDesignDecisionRoutes(app, {
    pool,
    auth,
    getAuth,
    requireProjectAccess,
  });
}
