import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import {
  createProjectAgentProfile,
  getProject,
  listProjectAgentProfiles,
  updateProjectAgentProfile,
  type AgentProfileCapability,
} from '@agentboard/core';
import { err, mapError } from '../errors.js';
import { asRecord } from '../parsers.js';
import type {
  AuthPreHandlerFactory,
  GetAuth,
  RequireProjectAccess,
} from './projectRouteTypes.js';

function parseCapabilities(value: unknown): AgentProfileCapability[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((item): item is AgentProfileCapability => typeof item === 'string');
}

export function registerProjectAgentProfileRoutes(
  app: FastifyInstance,
  input: {
    pool: Pool;
    auth: AuthPreHandlerFactory;
    getAuth: GetAuth;
    requireProjectAccess: RequireProjectAccess;
  }
): void {
  const { pool, auth, getAuth, requireProjectAccess } = input;

  app.get('/v1/projects/:id/agent-profiles', { preHandler: auth('projects:agent-profiles:list') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const identity = getAuth(req);
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(identity, project.id, reply)) return;
    try {
      return await listProjectAgentProfiles(pool, { projectId: id });
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.post('/v1/projects/:id/agent-profiles', { preHandler: auth('projects:agent-profiles:create') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const b = req.body as {
      key?: unknown;
      name?: unknown;
      capability?: unknown;
      capabilities?: unknown;
      executor_type?: unknown;
      executor_key?: unknown;
      executor_config?: unknown;
      prompt_template?: unknown;
      model_config?: unknown;
      enabled?: unknown;
    };
    if (typeof b?.key !== 'string' || typeof b?.name !== 'string' || typeof b?.capability !== 'string') {
      return err(reply, 400, 'bad_request', 'key, name, and capability are required');
    }
    if (b.executor_type !== undefined && b.executor_type !== 'remote_worker') {
      return err(reply, 400, 'bad_request', 'executor_type must be remote_worker');
    }
    try {
      const profile = await createProjectAgentProfile(pool, {
        projectId: id,
        profile: {
          key: b.key,
          name: b.name,
          capability: b.capability,
          capabilities: parseCapabilities(b.capabilities),
          executorType: b.executor_type as 'remote_worker' | undefined,
          executorKey: typeof b.executor_key === 'string' ? b.executor_key : undefined,
          executorConfig: asRecord(b.executor_config) ?? {},
          promptTemplate: typeof b.prompt_template === 'string' ? b.prompt_template : undefined,
          modelConfig: asRecord(b.model_config) ?? {},
          enabled: typeof b.enabled === 'boolean' ? b.enabled : undefined,
        },
      });
      return reply.code(201).send(profile);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.patch('/v1/projects/:id/agent-profiles/:profileId', { preHandler: auth('projects:agent-profiles:update') }, async (req, reply) => {
    const { id, profileId } = req.params as { id: string; profileId: string };
    const b = req.body as {
      key?: unknown;
      name?: unknown;
      capability?: unknown;
      capabilities?: unknown;
      executor_type?: unknown;
      executor_key?: unknown;
      executor_config?: unknown;
      prompt_template?: unknown;
      model_config?: unknown;
      enabled?: unknown;
    };
    if (b.executor_type !== undefined && b.executor_type !== 'remote_worker') {
      return err(reply, 400, 'bad_request', 'executor_type must be remote_worker');
    }
    try {
      return await updateProjectAgentProfile(pool, {
        projectId: id,
        profileId,
        profile: {
          key: typeof b.key === 'string' ? b.key : undefined,
          name: typeof b.name === 'string' ? b.name : undefined,
          capability: typeof b.capability === 'string' ? b.capability : undefined,
          capabilities: parseCapabilities(b.capabilities),
          executorType: b.executor_type as 'remote_worker' | undefined,
          executorKey: typeof b.executor_key === 'string' ? b.executor_key : undefined,
          executorConfig: asRecord(b.executor_config),
          promptTemplate: typeof b.prompt_template === 'string' ? b.prompt_template : undefined,
          modelConfig: asRecord(b.model_config),
          enabled: typeof b.enabled === 'boolean' ? b.enabled : undefined,
        },
      });
    } catch (e) {
      return mapError(e, reply);
    }
  });
}
