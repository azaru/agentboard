import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import {
  getProject,
  listProjectOutboxIssues,
  retryProjectOutboxIssue,
  type OutboxIssueKind,
} from '@agentboard/core';
import { err, mapError } from '../errors.js';
import type {
  AuthPreHandlerFactory,
  GetAuth,
  RequireProjectAccess,
} from './projectRouteTypes.js';

const OUTBOX_ISSUE_KINDS: OutboxIssueKind[] = [
  'comment_mirror',
  'documentation_publish',
  'pr_open',
  'work_item_transition',
];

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
    const q = req.query as { limit?: string };
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return;
    try {
      return await listProjectOutboxIssues(pool, {
        projectId: project.id,
        limit: q.limit ? Number(q.limit) : undefined,
      });
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.post('/v1/projects/:id/outbox-issues/:jobId/retry', { preHandler: auth('projects:outbox:retry') }, async (req, reply) => {
    const { id, jobId } = req.params as { id: string; jobId: string };
    const body = (req.body ?? {}) as { kind?: string };
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return;
    if (!OUTBOX_ISSUE_KINDS.includes(body.kind as OutboxIssueKind)) {
      return err(reply, 400, 'bad_request', `Body must include 'kind' as one of: ${OUTBOX_ISSUE_KINDS.join(', ')}`);
    }
    try {
      return await retryProjectOutboxIssue(pool, {
        projectId: project.id,
        kind: body.kind as OutboxIssueKind,
        jobId,
        actor: getAuth(req).name,
      });
    } catch (e) {
      return mapError(e, reply);
    }
  });
}
