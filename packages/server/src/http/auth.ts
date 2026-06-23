import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { getRunProjectScope, getTaskProjectScope, verifyToken } from '@agentboard/core';
import { err } from './errors.js';

export type Role = 'admin' | 'worker' | 'adapter';

export type AuthInfo = {
  id: string;
  name: string;
  role: string;
  organizationId: string | null;
  projectId: string | null;
  capabilities: string[];
};

type AuthenticatedRequest = FastifyRequest & { auth: AuthInfo };

const ALLOWED: Record<string, Role[]> = {
  'adapter-providers:list': ['admin', 'worker', 'adapter'],
  'project-templates:list': ['admin', 'worker', 'adapter'],
  'projects:create': ['admin'],
  'projects:list': ['admin', 'worker', 'adapter'],
  'projects:get': ['admin', 'worker', 'adapter'],
  'projects:integrations:list': ['admin', 'worker', 'adapter'],
  'projects:integrations:create': ['admin'],
  'projects:integrations:update': ['admin'],
  'projects:integrations:sync': ['admin'],
  'projects:tasks:create': ['admin', 'adapter'],
  'projects:tasks:list': ['admin', 'worker', 'adapter'],
  'projects:tasks:get': ['admin', 'worker', 'adapter'],
  'projects:tasks:context:get': ['admin', 'worker', 'adapter'],
  'projects:tasks:move': ['admin', 'worker', 'adapter'],
  'projects:tasks:claim': ['admin', 'worker'],
  'projects:tasks:release': ['admin', 'worker'],
  'projects:tasks:done': ['admin', 'worker'],
  'projects:tasks:comments:post': ['admin', 'worker', 'adapter'],
  'projects:tasks:comments:list': ['admin', 'worker', 'adapter'],
  'projects:tasks:context:post': ['admin', 'worker', 'adapter'],
  'projects:tasks:runs:post': ['admin', 'worker'],
  'projects:tasks:claim-next': ['admin', 'worker'],
  'projects:documentation:list': ['admin', 'worker', 'adapter'],
  'projects:documentation:get': ['admin', 'worker', 'adapter'],
  'projects:design-decisions:list': ['admin', 'worker', 'adapter'],
  'projects:design-decisions:get': ['admin', 'worker', 'adapter'],
  'projects:design-decisions:create': ['admin'],
  'projects:design-decisions:update': ['admin'],
  'projects:design-decisions:publish': ['admin'],
  'projects:agent-profiles:list': ['admin', 'worker', 'adapter'],
  'projects:agent-profiles:create': ['admin'],
  'projects:agent-profiles:update': ['admin'],
  'runs:list': ['admin', 'worker', 'adapter'],
  'runs:get': ['admin', 'worker', 'adapter'],
  'runs:work-item': ['admin', 'worker'],
  'runs:start': ['admin', 'worker'],
  'runs:finish': ['admin', 'worker'],
  'events:list': ['admin', 'worker', 'adapter'],
  'events:stream': ['admin', 'worker', 'adapter'],
};

export function createAuthHelpers(pool: Pool) {
  const auth = (
    routeKey: string,
    allowQueryToken = false
  ) => async (req: FastifyRequest, reply: FastifyReply) => {
    let token: string | undefined;

    const header = req.headers['authorization'];
    if (typeof header === 'string' && header.startsWith('Bearer ')) {
      token = header.slice(7);
    }

    if (!token && allowQueryToken) {
      const q = req.query as Record<string, string>;
      if (typeof q['token'] === 'string') token = q['token'];
    }

    if (!token) return err(reply, 401, 'unauthorized', 'Missing token');

    const identity = await verifyToken(pool, token);
    if (!identity) return err(reply, 401, 'unauthorized', 'Invalid token');

    const allowed = ALLOWED[routeKey] ?? (['admin', 'worker', 'adapter'] as Role[]);
    if (!allowed.includes(identity.role as Role)) {
      return err(reply, 403, 'forbidden', 'Insufficient role');
    }

    (req as AuthenticatedRequest).auth = identity;
  };

  const getAuth = (req: FastifyRequest) => (req as AuthenticatedRequest).auth;

  const hasProjectAccess = (identity: AuthInfo, projectId: string): boolean =>
    identity.role === 'admin' || identity.projectId === null || identity.projectId === projectId;

  const hasCapabilityAccess = (identity: AuthInfo, capability: string): boolean =>
    identity.role === 'admin' ||
    identity.capabilities.length === 0 ||
    identity.capabilities.includes(capability);

  const requireProjectAccess = (identity: AuthInfo, projectId: string, reply: FastifyReply): boolean => {
    if (hasProjectAccess(identity, projectId)) return true;
    err(reply, 403, 'forbidden', 'Token is not scoped to this project');
    return false;
  };

  const requireRunAccess = async (
    identity: AuthInfo,
    runId: string,
    reply: FastifyReply
  ): Promise<{ taskKey: string; projectId: string; capability: string } | null> => {
    const scope = await getRunProjectScope(pool, runId);
    if (!scope) {
      err(reply, 404, 'not_found', `Run '${runId}' not found`);
      return null;
    }
    const capability = scope.capability || scope.workflow;
    if (!requireProjectAccess(identity, scope.projectId, reply)) return null;
    if (!hasCapabilityAccess(identity, capability)) {
      err(reply, 403, 'forbidden', 'Token is not scoped to this capability');
      return null;
    }
    return { taskKey: scope.taskKey, projectId: scope.projectId, capability };
  };

  const requireTaskProjectAccess = async (
    identity: AuthInfo,
    key: string,
    reply: FastifyReply
  ): Promise<{ projectId: string } | null> => {
    const scope = await getTaskProjectScope(pool, key);
    if (!scope) {
      err(reply, 404, 'not_found', `Task '${key}' not found`);
      return null;
    }
    if (!requireProjectAccess(identity, scope.projectId, reply)) return null;
    return { projectId: scope.projectId };
  };

  return {
    auth,
    getAuth,
    hasCapabilityAccess,
    hasProjectAccess,
    requireProjectAccess,
    requireRunAccess,
    requireTaskProjectAccess,
  };
}
