import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { getProject, getProjectAdoption } from '@agentboard/core';
import { err, mapError } from '../errors.js';
import type {
  AuthPreHandlerFactory,
  GetAuth,
  RequireProjectAccess,
} from './projectRouteTypes.js';

export function registerProjectAdoptionRoutes(
  app: FastifyInstance,
  input: {
    pool: Pool;
    auth: AuthPreHandlerFactory;
    getAuth: GetAuth;
    requireProjectAccess: RequireProjectAccess;
  }
): void {
  const { pool, auth, getAuth, requireProjectAccess } = input;

  app.get('/v1/projects/:id/adoption', { preHandler: auth('projects:adoption:read') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const q = req.query as { windowDays?: string };
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return;
    try {
      const adoption = await getProjectAdoption(pool, {
        projectId: project.id,
        windowDays: q.windowDays ? Number.parseInt(q.windowDays, 10) : undefined,
      });
      return reply.send(adoption);
    } catch (e) {
      return mapError(e, reply);
    }
  });
}
