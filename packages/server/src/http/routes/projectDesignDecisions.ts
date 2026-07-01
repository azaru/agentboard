import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import {
  createProjectDesignDecision,
  getProjectDesignDecision,
  getProject,
  listProjectDesignDecisions,
  publishDesignDecision,
  updateProjectDesignDecision,
} from '@agentboard/core';
import {
  DesignDecisionCreateInputSchema,
  DesignDecisionListQuerySchema,
  DesignDecisionUpdateInputSchema,
} from '@agentboard/contracts';
import { err, mapError } from '../errors.js';
import {
  toDesignDecisionDto,
  toDesignDecisionDtos,
} from '../presenters/projectDesignDecisions.js';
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

  const actor = (req: Parameters<GetAuth>[0]) => getAuth(req).name || getAuth(req).id || 'api';

  app.get('/v1/projects/:id/design-decisions', { preHandler: auth('projects:design-decisions:list') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsedQuery = DesignDecisionListQuerySchema.safeParse(req.query ?? {});
    if (!parsedQuery.success) return err(reply, 400, 'bad_request', 'Invalid design decision query');
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return;
    try {
      const decisions = await listProjectDesignDecisions(pool, {
        projectId: project.id,
        query: parsedQuery.data.query,
        area: parsedQuery.data.area,
        status: parsedQuery.data.status,
        limit: parsedQuery.data.limit,
      });
      return toDesignDecisionDtos(decisions);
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
      const decision = await getProjectDesignDecision(pool, { projectId: project.id, key });
      return toDesignDecisionDto(decision);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.post('/v1/projects/:id/design-decisions', { preHandler: auth('projects:design-decisions:create') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return;
    try {
      const parsedDecision = DesignDecisionCreateInputSchema.safeParse(req.body ?? {});
      if (!parsedDecision.success) {
        return err(reply, 400, 'bad_request', parsedDecision.error.issues[0]?.message ?? 'Invalid design decision input');
      }
      const decision = await createProjectDesignDecision(pool, {
        projectId: project.id,
        decision: { ...parsedDecision.data, actor: actor(req) },
      });
      return reply.code(201).send(toDesignDecisionDto(decision));
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.patch('/v1/projects/:id/design-decisions/:key', { preHandler: auth('projects:design-decisions:update') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return;
    try {
      const parsedDecision = DesignDecisionUpdateInputSchema.safeParse(req.body ?? {});
      if (!parsedDecision.success) {
        return err(reply, 400, 'bad_request', parsedDecision.error.issues[0]?.message ?? 'Invalid design decision input');
      }
      const decision = await updateProjectDesignDecision(pool, {
        projectId: project.id,
        key,
        decision: { ...parsedDecision.data, actor: actor(req) },
      });
      return toDesignDecisionDto(decision);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.post('/v1/projects/:id/design-decisions/:key/publish', { preHandler: auth('projects:design-decisions:publish') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return;
    try {
      const decision = await publishDesignDecision(pool, project.id, key, actor(req));
      return toDesignDecisionDto(decision);
    } catch (e) {
      return mapError(e, reply);
    }
  });

}
