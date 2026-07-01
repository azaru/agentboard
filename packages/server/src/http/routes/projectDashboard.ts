import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { ProjectDashboardQuerySchema } from '@agentboard/contracts';
import { getProject, getProjectDashboard } from '@agentboard/core';
import { err, mapError } from '../errors.js';
import { toProjectDashboardDto } from '../presenters/projectDashboard.js';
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
    const parsedQuery = ProjectDashboardQuerySchema.safeParse(req.query ?? {});
    if (!parsedQuery.success) return err(reply, 400, 'bad_request', 'Invalid dashboard query');
    const identity = getAuth(req);
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(identity, project.id, reply)) return;
    try {
      const dashboard = await getProjectDashboard(pool, {
        projectId: project.id,
        windowDays: parsedQuery.data.windowDays,
      });
      return toProjectDashboardDto(dashboard);
    } catch (e) {
      return mapError(e, reply);
    }
  });
}
