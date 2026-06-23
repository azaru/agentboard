import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import {
  createProjectIntegrationSettings,
  discoverProjectIntegrationSettings,
  listProjectIntegrationCatalog,
  listProjectIntegrationSettings,
  syncProjectIntegration,
  updateProjectIntegrationSettings,
} from '@agentboard/core';
import { getAdapter } from '../../adapters/registry.js';
import { createAdapterSyncRuntime } from '../../adapters/syncRuntime.js';
import { err, mapError } from '../errors.js';
import { asRecord, parseCredentials } from '../parsers.js';
import type {
  AuthPreHandlerFactory,
  GetAuth,
} from './projectRouteTypes.js';

export function registerProjectIntegrationRoutes(
  app: FastifyInstance,
  input: {
    pool: Pool;
    auth: AuthPreHandlerFactory;
    getAuth: GetAuth;
  }
): void {
  const { pool, auth, getAuth } = input;

  app.get('/v1/projects/:id/integrations', { preHandler: auth('projects:integrations:list') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      return await listProjectIntegrationSettings(pool, { projectId: id });
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.post('/v1/projects/:id/integrations', { preHandler: auth('projects:integrations:create') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = req.body as {
      provider?: unknown;
      name?: unknown;
      config?: unknown;
      credentialsRef?: unknown;
      credentials?: unknown;
      discover?: unknown;
      enabled?: unknown;
    };
    if (typeof body?.provider !== 'string') return err(reply, 400, 'bad_request', 'provider is required');

    try {
      const credentials = parseCredentials(body) ?? undefined;
      const integration = await createProjectIntegrationSettings(pool, {
        projectId: id,
        provider: body.provider,
        name: typeof body.name === 'string' ? body.name : undefined,
        config: asRecord(body.config),
        credentialsRef: typeof body.credentialsRef === 'string' ? body.credentialsRef : undefined,
        credentials,
        enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
        discover: body.discover === true,
        discoverCapabilityForProvider: provider => getAdapter(provider)?.capabilities.discover,
      });
      return reply.code(201).send(integration);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.post('/v1/projects/:id/integrations/discover', { preHandler: auth('projects:integrations:discover') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = req.body as {
      provider?: unknown;
      config?: unknown;
      credentials?: unknown;
    };
    if (typeof body?.provider !== 'string') return err(reply, 400, 'bad_request', 'provider is required');

    try {
      return await discoverProjectIntegrationSettings(pool, {
        projectId: id,
        provider: body.provider,
        config: asRecord(body.config),
        credentials: parseCredentials(body, true),
        discoverCapabilityForProvider: provider => getAdapter(provider)?.capabilities.discover,
      });
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.post('/v1/projects/:id/integrations/catalog', { preHandler: auth('projects:integrations:discover') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = req.body as {
      provider?: unknown;
      resource?: unknown;
      params?: unknown;
      credentials?: unknown;
    };
    if (typeof body?.provider !== 'string') return err(reply, 400, 'bad_request', 'provider is required');
    if (typeof body?.resource !== 'string') return err(reply, 400, 'bad_request', 'resource is required');

    try {
      return await listProjectIntegrationCatalog(pool, {
        projectId: id,
        provider: body.provider,
        resource: body.resource,
        params: asRecord(body.params),
        credentials: parseCredentials(body, true),
        catalogCapabilityForProvider: provider => getAdapter(provider)?.capabilities.catalog,
      });
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.patch('/v1/projects/:id/integrations/:integrationId', { preHandler: auth('projects:integrations:update') }, async (req, reply) => {
    const { id, integrationId } = req.params as { id: string; integrationId: string };
    const body = req.body as {
      name?: unknown;
      config?: unknown;
      credentialsRef?: unknown;
      credentials?: unknown;
      enabled?: unknown;
    };

    try {
      return await updateProjectIntegrationSettings(pool, {
        projectId: id,
        integrationId,
        name: typeof body.name === 'string' ? body.name : undefined,
        config: asRecord(body.config),
        credentialsRef:
          typeof body.credentialsRef === 'string' || body.credentialsRef === null
            ? body.credentialsRef
            : undefined,
        credentials: parseCredentials(body, true),
        enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
      });
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.post('/v1/projects/:id/integrations/:integrationId/sync', { preHandler: auth('projects:integrations:sync') }, async (req, reply) => {
    const { id, integrationId } = req.params as { id: string; integrationId: string };

    try {
      const result = await syncProjectIntegration(pool, {
        projectId: id,
        integrationId,
        runtime: createAdapterSyncRuntime(pool),
        actor: getAuth(req).name,
        syncCapabilityForProvider: provider => getAdapter(provider)?.capabilities.sync,
      });
      return reply.send(result);
    } catch (e) {
      return mapError(e, reply);
    }
  });
}
