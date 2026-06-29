import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import {
  getProject,
  getProjectRunEvidence,
  listProjectMemorySyncIssues,
  listProjectRunEvidence,
  type RunContextEvidenceSnapshot,
} from '@agentboard/core';
import { err, mapError } from '../errors.js';
import type {
  AuthPreHandlerFactory,
  GetAuth,
  RequireProjectAccess,
} from './projectRouteTypes.js';

function evidenceSummary(snapshot: RunContextEvidenceSnapshot) {
  return {
    id: snapshot.id,
    projectId: snapshot.projectId,
    runId: snapshot.runId,
    taskId: snapshot.taskId,
    sourceKeys: snapshot.sourceKeys,
    evidenceCount: snapshot.evidence.length,
    documentationCount: snapshot.documentation.length,
    metadata: snapshot.metadata,
    renderedContextHash: snapshot.renderedContextHash,
    renderedContextBytes: snapshot.renderedContextBytes,
    renderedContextTokensEstimate: snapshot.renderedContextTokensEstimate,
    renderedContextRecordedAt: snapshot.renderedContextRecordedAt,
    createdAt: snapshot.createdAt,
  };
}

function evidenceDetail(snapshot: RunContextEvidenceSnapshot) {
  return {
    id: snapshot.id,
    projectId: snapshot.projectId,
    runId: snapshot.runId,
    taskId: snapshot.taskId,
    sourceKeys: snapshot.sourceKeys,
    evidence: snapshot.evidence,
    documentation: snapshot.documentation,
    metadata: snapshot.metadata,
    renderedContext: snapshot.renderedContext,
    renderedContextHash: snapshot.renderedContextHash,
    renderedContextBytes: snapshot.renderedContextBytes,
    renderedContextTokensEstimate: snapshot.renderedContextTokensEstimate,
    renderedContextRecordedAt: snapshot.renderedContextRecordedAt,
    deliveredContextFiles: snapshot.deliveredContextFiles,
    createdAt: snapshot.createdAt,
  };
}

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
    const q = req.query as { include_resolved?: string; limit?: string };
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return;
    try {
      return await listProjectMemorySyncIssues(pool, {
        projectId: project.id,
        includeResolved: q.include_resolved === 'true',
        limit: q.limit ? Number(q.limit) : undefined,
      });
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.get('/v1/projects/:id/run-evidence', { preHandler: auth('projects:run-evidence:list') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const q = req.query as { limit?: string };
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return;
    try {
      const snapshots = await listProjectRunEvidence(pool, {
        projectId: project.id,
        limit: q.limit ? Number(q.limit) : undefined,
      });
      return snapshots.map(evidenceSummary);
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
      return evidenceDetail(snapshot);
    } catch (e) {
      return mapError(e, reply);
    }
  });
}
