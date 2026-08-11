import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { getProject, type Project } from '@agentboard/core';
import type { AuthInfo, AuthPreHandlerFactory } from '../auth.js';
import { err } from '../errors.js';

export type { AuthPreHandlerFactory } from '../auth.js';

export type GetAuth = (req: FastifyRequest) => AuthInfo;

export type RequireProjectAccess = (
  identity: AuthInfo,
  projectId: string,
  reply: FastifyReply
) => boolean;

export async function loadAuthorizedProject(
  pool: Pool,
  projectIdOrSlug: string,
  identity: AuthInfo,
  requireProjectAccess: RequireProjectAccess,
  reply: FastifyReply,
): Promise<Project | null> {
  if (identity.role !== 'admin' && identity.projectId === null) {
    err(reply, 403, 'forbidden', 'Token is not scoped to a project');
    return null;
  }
  const project = await getProject(pool, projectIdOrSlug);
  if (!project) {
    err(reply, 404, 'not_found', `Project '${projectIdOrSlug}' not found`);
    return null;
  }
  if (!requireProjectAccess(identity, project.id, reply)) return null;
  return project;
}
