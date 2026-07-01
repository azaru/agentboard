import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import {
  ProjectIntegrationCreateInputSchema,
  ProjectIntegrationCatalogInputSchema,
  ProjectIntegrationDiscoverInputSchema,
  ProjectIntegrationUpdateInputSchema,
} from '@agentboard/contracts';
import {
  createProjectIntegrationSettings,
  discoverProjectIntegrationSettings,
  listProjectIntegrationCatalog,
  listProjectIntegrationSettings,
  updateProjectIntegrationSettings,
} from '@agentboard/core';
import { getAdapter } from '../../adapters/registry.js';
import { err, mapError } from '../errors.js';
import {
  toProjectIntegrationCatalogResultDto,
  toProjectIntegrationDiscoveryResultDto,
  toProjectIntegrationDto,
  toProjectIntegrationDtos,
} from '../presenters/projectIntegrations.js';
import type {
  AuthPreHandlerFactory,
} from './projectRouteTypes.js';

export function registerProjectIntegrationRoutes(
  app: FastifyInstance,
  input: {
    pool: Pool;
    auth: AuthPreHandlerFactory;
  }
): void {
  const { pool, auth } = input;

  app.get('/v1/projects/:id/integrations', { preHandler: auth('projects:integrations:list') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      const integrations = await listProjectIntegrationSettings(pool, { projectId: id });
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
      const integration = await createProjectIntegrationSettings(pool, {
        projectId: id,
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

  app.post('/v1/projects/:id/integrations/discover', { preHandler: auth('projects:integrations:discover') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = ProjectIntegrationDiscoverInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return err(reply, 400, 'bad_request', parsed.error.issues[0]?.message ?? 'Invalid integration discover input');
    }

    try {
      const result = await discoverProjectIntegrationSettings(pool, {
        projectId: id,
        provider: parsed.data.provider,
        config: parsed.data.config,
        credentials: parsed.data.credentials,
        discoverCapabilityForProvider: provider => getAdapter(provider)?.capabilities.discover,
      });
      return toProjectIntegrationDiscoveryResultDto(result);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.post('/v1/projects/:id/integrations/catalog', { preHandler: auth('projects:integrations:discover') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = ProjectIntegrationCatalogInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return err(reply, 400, 'bad_request', parsed.error.issues[0]?.message ?? 'Invalid integration catalog input');
    }

    try {
      const result = await listProjectIntegrationCatalog(pool, {
        projectId: id,
        provider: parsed.data.provider,
        resource: parsed.data.resource,
        params: parsed.data.params,
        credentials: parsed.data.credentials,
        catalogCapabilityForProvider: provider => getAdapter(provider)?.capabilities.catalog,
      });
      return toProjectIntegrationCatalogResultDto(result);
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
      const integration = await updateProjectIntegrationSettings(pool, {
        projectId: id,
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
