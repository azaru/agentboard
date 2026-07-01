import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import {
  ProjectOutboxIssueRetryInputSchema,
  ProjectOutboxIssuesQuerySchema,
} from '@agentboard/contracts';
import {
  getProject,
  listProjectOutboxIssues,
  retryProjectOutboxIssue,
} from '@agentboard/core';
import { err, mapError } from '../errors.js';
import {
  toOutboxIssueDto,
  toOutboxIssueDtos,
} from '../presenters/outboxIssues.js';
import type {
  AuthPreHandlerFactory,
  GetAuth,
  RequireProjectAccess,
} from './projectRouteTypes.js';

export function registerProjectOutboxRoutes(
  app: FastifyInstance,
  input: {
    pool: Pool;
    auth: AuthPreHandlerFactory;
    getAuth: GetAuth;
    requireProjectAccess: RequireProjectAccess;
  }
): void {
  const { pool, auth, getAuth, requireProjectAccess } = input;

  app.get('/v1/projects/:id/outbox-issues', { preHandler: auth('projects:outbox:list') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsedQuery = ProjectOutboxIssuesQuerySchema.safeParse(req.query ?? {});
    if (!parsedQuery.success) return err(reply, 400, 'bad_request', 'Invalid outbox issues query');
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return;
    try {
      const issues = await listProjectOutboxIssues(pool, {
        projectId: project.id,
        limit: parsedQuery.data.limit,
      });
      return toOutboxIssueDtos(issues);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.post('/v1/projects/:id/outbox-issues/:jobId/retry', { preHandler: auth('projects:outbox:retry') }, async (req, reply) => {
    const { id, jobId } = req.params as { id: string; jobId: string };
    const parsedBody = ProjectOutboxIssueRetryInputSchema.safeParse(req.body ?? {});
    if (!parsedBody.success) return err(reply, 400, 'bad_request', 'Invalid outbox retry body');
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return;
    try {
      const issue = await retryProjectOutboxIssue(pool, {
        projectId: project.id,
        kind: parsedBody.data.kind,
        jobId,
        actor: getAuth(req).name,
      });
      return toOutboxIssueDto(issue);
    } catch (e) {
      return mapError(e, reply);
    }
  });
}
