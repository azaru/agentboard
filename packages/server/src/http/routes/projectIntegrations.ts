import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import {
  ProjectIntegrationCreateInputSchema,
  ProjectIntegrationUpdateInputSchema,
} from '@agentboard/contracts';
import {
  createProjectIntegrationSettings,
  listProjectIntegrationSettings,
  updateProjectIntegrationSettings,
} from '@agentboard/core';
import { err, mapError } from '../errors.js';
import {
  toProjectIntegrationDto,
  toProjectIntegrationDtos,
} from '../presenters/projectIntegrations.js';
import type {
  AuthPreHandlerFactory,
  GetAuth,
  RequireProjectAccess,
} from './projectRouteTypes.js';
import { loadAuthorizedProject } from './projectRouteTypes.js';

export function registerProjectIntegrationRoutes(
  app: FastifyInstance,
  input: {
    pool: Pool;
    auth: AuthPreHandlerFactory;
    getAuth: GetAuth;
    requireProjectAccess: RequireProjectAccess;
  }
): void {
  const { pool, auth, getAuth, requireProjectAccess } = input;

  app.get('/v1/projects/:id/integrations', { preHandler: auth('projects:integrations:list') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      const project = await loadAuthorizedProject(pool, id, getAuth(req), requireProjectAccess, reply);
      if (!project) return;
      const integrations = await listProjectIntegrationSettings(pool, { projectId: project.id });
      return toProjectIntegrationDtos(integrations);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.post('/v1/projects/:id/integrations', { preHandler: auth('projects:integrations:create') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = ProjectIntegrationCreateInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return err(reply, 400, 'bad_request', parsed.error.issues[0]?.message ?? 'Invalid integration create input');
    }

    try {
      const project = await loadAuthorizedProject(pool, id, getAuth(req), requireProjectAccess, reply);
      if (!project) return;
      const integration = await createProjectIntegrationSettings(pool, {
        projectId: project.id,
        provider: parsed.data.provider,
        name: parsed.data.name,
        config: parsed.data.config,
        credentialsRef: parsed.data.credentialsRef,
        credentials: parsed.data.credentials,
        enabled: parsed.data.enabled,
      });
      return reply.code(201).send(toProjectIntegrationDto(integration));
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.patch('/v1/projects/:id/integrations/:integrationId', { preHandler: auth('projects:integrations:update') }, async (req, reply) => {
    const { id, integrationId } = req.params as { id: string; integrationId: string };
    const parsed = ProjectIntegrationUpdateInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return err(reply, 400, 'bad_request', parsed.error.issues[0]?.message ?? 'Invalid integration update input');
    }

    try {
      const project = await loadAuthorizedProject(pool, id, getAuth(req), requireProjectAccess, reply);
      if (!project) return;
      const integration = await updateProjectIntegrationSettings(pool, {
        projectId: project.id,
        integrationId,
        name: parsed.data.name,
        config: parsed.data.config,
        credentialsRef: parsed.data.credentialsRef,
        credentials: parsed.data.credentials,
        enabled: parsed.data.enabled,
      });
      return toProjectIntegrationDto(integration);
    } catch (e) {
      return mapError(e, reply);
    }
  });

}
