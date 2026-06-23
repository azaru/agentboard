import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import {
  getProjectDocumentationDocument,
  getProject,
  searchProjectDocumentation,
} from '@agentboard/core';
import { err, mapError } from '../errors.js';
import type {
  AuthPreHandlerFactory,
  GetAuth,
  RequireProjectAccess,
} from './projectRouteTypes.js';

export function registerProjectDocumentationRoutes(
  app: FastifyInstance,
  input: {
    pool: Pool;
    auth: AuthPreHandlerFactory;
    getAuth: GetAuth;
    requireProjectAccess: RequireProjectAccess;
  }
): void {
  const { pool, auth, getAuth, requireProjectAccess } = input;

  app.get('/v1/projects/:id/documentation', { preHandler: auth('projects:documentation:list') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const q = req.query as { query?: string; limit?: string };
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return;
    try {
      return await searchProjectDocumentation(pool, {
        projectId: project.id,
        query: q.query,
        limit: q.limit ? Number(q.limit) : undefined,
      });
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.get('/v1/projects/:id/documentation/:docId', { preHandler: auth('projects:documentation:get') }, async (req, reply) => {
    const { id, docId } = req.params as { id: string; docId: string };
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return;
    try {
      return await getProjectDocumentationDocument(pool, {
        projectId: project.id,
        documentId: docId,
      });
    } catch (e) {
      return mapError(e, reply);
    }
  });
}
