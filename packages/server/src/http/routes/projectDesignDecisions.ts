import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import {
  getProjectDesignDecision,
  getProject,
  listProjectDesignDecisions,
  type DesignDecisionStatus,
} from '@agentboard/core';
import { err, mapError } from '../errors.js';
import type {
  AuthPreHandlerFactory,
  GetAuth,
  RequireProjectAccess,
} from './projectRouteTypes.js';

export function registerProjectDesignDecisionRoutes(
  app: FastifyInstance,
  input: {
    pool: Pool;
    auth: AuthPreHandlerFactory;
    getAuth: GetAuth;
    requireProjectAccess: RequireProjectAccess;
  }
): void {
  const { pool, auth, getAuth, requireProjectAccess } = input;

  app.get('/v1/projects/:id/design-decisions', { preHandler: auth('projects:design-decisions:list') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const q = req.query as { query?: string; area?: string; status?: string; limit?: string };
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return;
    try {
      return await listProjectDesignDecisions(pool, {
        projectId: project.id,
        query: q.query,
        area: q.area,
        status: q.status as DesignDecisionStatus | undefined,
        limit: q.limit ? Number(q.limit) : undefined,
      });
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.get('/v1/projects/:id/design-decisions/:key', { preHandler: auth('projects:design-decisions:get') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return;
    try {
      return await getProjectDesignDecision(pool, { projectId: project.id, key });
    } catch (e) {
      return mapError(e, reply);
    }
  });
}
