import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import {
  ProjectMemorySyncIssuesQuerySchema,
  ProjectRunEvidenceListQuerySchema,
} from '@agentboard/contracts';
import {
  getProject,
  getProjectRunEvidence,
  listProjectMemorySyncIssues,
  listProjectRunEvidence,
} from '@agentboard/core';
import { err, mapError } from '../errors.js';
import {
  toRunEvidenceSnapshotDto,
  toRunEvidenceSummaryDto,
} from '../presenters/runEvidence.js';
import { toDocumentationSyncIssueDtos } from '../presenters/projectDocumentation.js';
import type {
  AuthPreHandlerFactory,
  GetAuth,
  RequireProjectAccess,
} from './projectRouteTypes.js';

export function registerProjectMemoryRoutes(
  app: FastifyInstance,
  input: {
    pool: Pool;
    auth: AuthPreHandlerFactory;
    getAuth: GetAuth;
    requireProjectAccess: RequireProjectAccess;
  }
): void {
  const { pool, auth, getAuth, requireProjectAccess } = input;

  app.get('/v1/projects/:id/memory/sync-issues', { preHandler: auth('projects:memory:sync-issues') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsedQuery = ProjectMemorySyncIssuesQuerySchema.safeParse(req.query ?? {});
    if (!parsedQuery.success) return err(reply, 400, 'bad_request', 'Invalid memory sync issues query');
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return;
    try {
      const issues = await listProjectMemorySyncIssues(pool, {
        projectId: project.id,
        includeResolved: parsedQuery.data.includeResolved,
        limit: parsedQuery.data.limit,
      });
      return toDocumentationSyncIssueDtos(issues);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.get('/v1/projects/:id/run-evidence', { preHandler: auth('projects:run-evidence:list') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsedQuery = ProjectRunEvidenceListQuerySchema.safeParse(req.query ?? {});
    if (!parsedQuery.success) return err(reply, 400, 'bad_request', 'Invalid run evidence query');
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return;
    try {
      const snapshots = await listProjectRunEvidence(pool, {
        projectId: project.id,
        limit: parsedQuery.data.limit,
      });
      return snapshots.map(toRunEvidenceSummaryDto);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.get('/v1/projects/:id/run-evidence/:runId', { preHandler: auth('projects:run-evidence:get') }, async (req, reply) => {
    const { id, runId } = req.params as { id: string; runId: string };
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return;
    try {
      const snapshot = await getProjectRunEvidence(pool, {
        projectId: project.id,
        runId,
      });
      return toRunEvidenceSnapshotDto(snapshot);
    } catch (e) {
      return mapError(e, reply);
    }
  });
}
