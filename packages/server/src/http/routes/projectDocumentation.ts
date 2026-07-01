import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { ProjectDocumentationSearchQuerySchema } from '@agentboard/contracts';
import {
  getProjectDocumentationDocument,
  getProject,
  searchProjectDocumentation,
} from '@agentboard/core';
import { err, mapError } from '../errors.js';
import {
  toDocumentationDocumentDto,
  toDocumentationSearchResultDtos,
} from '../presenters/projectDocumentation.js';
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
    const parsedQuery = ProjectDocumentationSearchQuerySchema.safeParse(req.query ?? {});
    if (!parsedQuery.success) return err(reply, 400, 'bad_request', 'Invalid documentation query');
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return;
    try {
      const results = await searchProjectDocumentation(pool, {
        projectId: project.id,
        query: parsedQuery.data.query,
        limit: parsedQuery.data.limit,
      });
      return toDocumentationSearchResultDtos(results);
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
      const document = await getProjectDocumentationDocument(pool, {
        projectId: project.id,
        documentId: docId,
      });
      return toDocumentationDocumentDto(document);
    } catch (e) {
      return mapError(e, reply);
    }
  });
}
