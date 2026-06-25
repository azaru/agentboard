import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { getProject, getProjectDashboard } from '@agentboard/core';
import { err, mapError } from '../errors.js';
import type {
  AuthPreHandlerFactory,
  GetAuth,
  RequireProjectAccess,
} from './projectRouteTypes.js';

export function registerProjectDashboardRoutes(
  app: FastifyInstance,
  input: {
    pool: Pool;
    auth: AuthPreHandlerFactory;
    getAuth: GetAuth;
    requireProjectAccess: RequireProjectAccess;
  }
): void {
  const { pool, auth, getAuth, requireProjectAccess } = input;

  app.get('/v1/projects/:id/dashboard', { preHandler: auth('projects:dashboard:read') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const q = req.query as { windowDays?: string };
    const identity = getAuth(req);
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(identity, project.id, reply)) return;
    const windowDays = q.windowDays !== undefined ? Number(q.windowDays) : undefined;
    if (windowDays !== undefined && (!Number.isFinite(windowDays) || windowDays <= 0)) {
      return err(reply, 400, 'bad_request', 'windowDays must be a positive number');
    }
    try {
      return await getProjectDashboard(pool, {
        projectId: project.id,
        windowDays,
      });
    } catch (e) {
      return mapError(e, reply);
    }
  });
}
