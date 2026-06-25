import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { exportProjectAuditEvents, getProject } from '@agentboard/core';
import { err, mapError } from '../errors.js';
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
    const query = req.query as {
      actor?: string;
      type?: string;
      since?: string;
      until?: string;
      limit?: string;
    };
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return;

    const since = parseAuditDate(query.since);
    const until = parseAuditDate(query.until);
    const limit = parseAuditLimit(query.limit);
    if (since === false || until === false) {
      return err(reply, 400, 'bad_request', 'since and until must be valid ISO dates');
    }
    if (limit === false) {
      return err(reply, 400, 'bad_request', 'limit must be a positive integer');
    }

    try {
      return await exportProjectAuditEvents(pool, {
        projectId: project.id,
        actor: query.actor,
        type: query.type,
        since,
        until,
        limit,
      });
    } catch (err) {
      return mapError(err, reply);
    }
  });
}

function parseAuditDate(value: string | undefined): Date | undefined | false {
  if (!value) return undefined;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? false : parsed;
}

function parseAuditLimit(value: string | undefined): number | undefined | false {
  if (!value) return undefined;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : false;
}
