import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import {
  AgentProfileCreateInputSchema,
  AgentProfileUpdateInputSchema,
} from '@agentboard/contracts';
import {
  createAgentProfile,
  getProject,
  listAgentProfiles,
  updateAgentProfile,
} from '@agentboard/core';
import { err, mapError } from '../errors.js';
import {
  toAgentProfileDto,
  toAgentProfileDtos,
} from '../presenters/projectAgentProfiles.js';
import type {
  AuthPreHandlerFactory,
  GetAuth,
  RequireProjectAccess,
} from './projectRouteTypes.js';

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
      const profiles = await listAgentProfiles(pool, id);
      return toAgentProfileDtos(profiles);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.post('/v1/projects/:id/agent-profiles', { preHandler: auth('projects:agent-profiles:create') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsedBody = AgentProfileCreateInputSchema.safeParse(req.body ?? {});
    if (!parsedBody.success) return err(reply, 400, 'bad_request', 'Invalid agent profile body');
    try {
      const profile = await createAgentProfile(pool, id, parsedBody.data);
      return reply.code(201).send(toAgentProfileDto(profile));
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.patch('/v1/projects/:id/agent-profiles/:profileId', { preHandler: auth('projects:agent-profiles:update') }, async (req, reply) => {
    const { id, profileId } = req.params as { id: string; profileId: string };
    const parsedBody = AgentProfileUpdateInputSchema.safeParse(req.body ?? {});
    if (!parsedBody.success) return err(reply, 400, 'bad_request', 'Invalid agent profile body');
    try {
      const profile = await updateAgentProfile(pool, id, profileId, parsedBody.data);
      return toAgentProfileDto(profile);
    } catch (e) {
      return mapError(e, reply);
    }
  });
}
