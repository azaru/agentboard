import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { ProjectAuditQuerySchema } from '@agentboard/contracts';
import { exportProjectAuditEvents, getProject } from '@agentboard/core';
import { err, mapError } from '../errors.js';
import { toProjectAuditEventDtos } from '../presenters/projectAudit.js';
import type {
  AuthPreHandlerFactory,
  GetAuth,
  RequireProjectAccess,
} from './projectRouteTypes.js';

export function registerProjectAuditRoutes(
  app: FastifyInstance,
  input: {
    pool: Pool;
    auth: AuthPreHandlerFactory;
    getAuth: GetAuth;
    requireProjectAccess: RequireProjectAccess;
  }
): void {
  const { pool, auth, getAuth, requireProjectAccess } = input;

  app.get('/v1/projects/:id/audit', { preHandler: auth('projects:audit:export') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return;
    const parsedQuery = ProjectAuditQuerySchema.safeParse(req.query ?? {});
    if (!parsedQuery.success) {
      const path = parsedQuery.error.issues[0]?.path[0];
      if (path === 'since' || path === 'until') {
        return err(reply, 400, 'bad_request', 'since and until must be valid ISO dates');
      }
      if (path === 'limit') {
        return err(reply, 400, 'bad_request', 'limit must be a positive integer');
      }
      return err(reply, 400, 'bad_request', 'Invalid audit query');
    }
    const query = parsedQuery.data;

    try {
      const events = await exportProjectAuditEvents(pool, {
        projectId: project.id,
        actor: query.actor,
        type: query.type,
        since: query.since ? new Date(query.since) : undefined,
        until: query.until ? new Date(query.until) : undefined,
        limit: query.limit,
      });
      return toProjectAuditEventDtos(events);
    } catch (err) {
      return mapError(err, reply);
    }
  });
}
