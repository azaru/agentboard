import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import {
  createProjectDesignDecision,
  getProjectDesignDecision,
  getProject,
  listProjectDesignDecisions,
  publishDesignDecision,
  updateProjectDesignDecision,
  type DesignDecisionStatus,
  type DesignDecisionType,
} from '@agentboard/core';
import { err, mapError } from '../errors.js';
import { hasOwn, stringArray } from '../parsers.js';
import type {
  AuthPreHandlerFactory,
  GetAuth,
  ProcessPublishJobRefs,
  RequireProjectAccess,
} from './projectRouteTypes.js';

export function registerProjectDesignDecisionRoutes(
  app: FastifyInstance,
  input: {
    pool: Pool;
    auth: AuthPreHandlerFactory;
    getAuth: GetAuth;
    requireProjectAccess: RequireProjectAccess;
    processPublishJobRefs: ProcessPublishJobRefs;
  }
): void {
  const { pool, auth, getAuth, requireProjectAccess, processPublishJobRefs } = input;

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

  app.post('/v1/projects/:id/design-decisions', { preHandler: auth('projects:design-decisions:create') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const b = req.body as Record<string, unknown>;
    if (typeof b?.['key'] !== 'string' || typeof b?.['title'] !== 'string' || typeof b?.['decision_type'] !== 'string') {
      return err(reply, 400, 'bad_request', 'key, title, and decision_type are required');
    }
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return;
    try {
      const decision = await createProjectDesignDecision(pool, {
        projectId: project.id,
        decision: {
          key: b['key'],
          title: b['title'],
          status: typeof b['status'] === 'string' ? b['status'] as DesignDecisionStatus : undefined,
          decisionType: b['decision_type'] as DesignDecisionType,
          areaKeys: stringArray(b['area_keys']),
          context: typeof b['context'] === 'string' ? b['context'] : undefined,
          decision: typeof b['decision'] === 'string' ? b['decision'] : undefined,
          consequences: typeof b['consequences'] === 'string' ? b['consequences'] : undefined,
          constraints: typeof b['constraints'] === 'string' ? b['constraints'] : undefined,
          supersedesKey: typeof b['supersedes_key'] === 'string' ? b['supersedes_key'] : undefined,
          sourceLinks: stringArray(b['source_links']),
          confluencePublishKey: typeof b['confluence_publish_key'] === 'string' ? b['confluence_publish_key'] : undefined,
          decidedAt: typeof b['decided_at'] === 'string' ? b['decided_at'] : undefined,
          lastVerifiedAt: typeof b['last_verified_at'] === 'string' ? b['last_verified_at'] : undefined,
          actor: getAuth(req).name,
        },
      });
      return reply.code(201).send(decision);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.patch('/v1/projects/:id/design-decisions/:key', { preHandler: auth('projects:design-decisions:update') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const b = req.body as Record<string, unknown>;
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return;
    try {
      return await updateProjectDesignDecision(pool, {
        projectId: project.id,
        key,
        decision: {
          key: typeof b['key'] === 'string' ? b['key'] : undefined,
          title: typeof b['title'] === 'string' ? b['title'] : undefined,
          status: typeof b['status'] === 'string' ? b['status'] as DesignDecisionStatus : undefined,
          decisionType: typeof b['decision_type'] === 'string' ? b['decision_type'] as DesignDecisionType : undefined,
          areaKeys: hasOwn(b, 'area_keys') ? stringArray(b['area_keys']) : undefined,
          context: typeof b['context'] === 'string' ? b['context'] : undefined,
          decision: typeof b['decision'] === 'string' ? b['decision'] : undefined,
          consequences: typeof b['consequences'] === 'string' ? b['consequences'] : undefined,
          constraints: typeof b['constraints'] === 'string' ? b['constraints'] : undefined,
          supersedesKey: hasOwn(b, 'supersedes_key') && (typeof b['supersedes_key'] === 'string' || b['supersedes_key'] === null)
            ? b['supersedes_key']
            : undefined,
          sourceLinks: hasOwn(b, 'source_links') ? stringArray(b['source_links']) : undefined,
          confluencePublishKey: hasOwn(b, 'confluence_publish_key') && (typeof b['confluence_publish_key'] === 'string' || b['confluence_publish_key'] === null)
            ? b['confluence_publish_key']
            : undefined,
          decidedAt: hasOwn(b, 'decided_at') && (typeof b['decided_at'] === 'string' || b['decided_at'] === null)
            ? b['decided_at']
            : undefined,
          lastVerifiedAt: hasOwn(b, 'last_verified_at') && (typeof b['last_verified_at'] === 'string' || b['last_verified_at'] === null)
            ? b['last_verified_at']
            : undefined,
          actor: getAuth(req).name,
        },
      });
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
      const published = await publishDesignDecision(pool, project.id, key, getAuth(req).name);
      await processPublishJobRefs(project.id, published.publishJobs, { actor: getAuth(req).name });
      return published.decision;
    } catch (e) {
      return mapError(e, reply);
    }
  });
}
