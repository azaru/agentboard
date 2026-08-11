import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { verifyToken } from '@agentboard/core';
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

export const ROUTE_PERMISSIONS = {
  'projects:create': ['admin'],
  'projects:delete': ['admin'],
  'projects:list': ['admin', 'worker', 'adapter'],
  'projects:get': ['admin', 'worker', 'adapter'],
  'projects:integrations:list': ['admin', 'worker', 'adapter'],
  'projects:integrations:create': ['admin'],
  'projects:integrations:update': ['admin'],
  'projects:collaborative-edit:create': ['admin', 'adapter'],
  'projects:collaborative-edit:list': ['admin'],
  'projects:collaborative-edit:get': ['admin'],
  'projects:collaborative-edit:workspace': ['admin'],
  'projects:collaborative-edit:answer': ['admin'],
  'projects:collaborative-edit:approve': ['admin'],
  'projects:runner-pairings:create': ['admin'],
  'projects:runners:list': ['admin'],
  'projects:runners:heartbeat': ['worker'],
  'projects:repositories:create': ['admin'],
  'projects:repositories:list': ['admin'],
  'projects:agent-jobs:claim': ['worker'],
  'projects:agent-jobs:heartbeat': ['worker'],
  'projects:agent-jobs:complete': ['worker'],
  'projects:agent-jobs:fail': ['worker'],
  'projects:execution:create': ['admin'],
  'projects:execution:list': ['admin'],
  'projects:execution:get': ['admin'],
} as const satisfies Record<string, readonly Role[]>;

export type RoutePermission = keyof typeof ROUTE_PERMISSIONS;

export type AuthPreHandlerFactory = (
  routeKey: RoutePermission
) => (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

export function createAuthHelpers(pool: Pool) {
  const auth: AuthPreHandlerFactory = (routeKey) => {
    const allowed = ROUTE_PERMISSIONS[routeKey];
    if (!allowed) {
      throw new Error(`Unknown route permission '${String(routeKey)}'`);
    }

    return async (req: FastifyRequest, reply: FastifyReply) => {
      let token: string | undefined;

      const header = req.headers['authorization'];
      if (typeof header === 'string' && header.startsWith('Bearer ')) {
        token = header.slice(7);
      }

      if (!token) return err(reply, 401, 'unauthorized', 'Missing token');

      const identity = await verifyToken(pool, token);
      if (!identity) return err(reply, 401, 'unauthorized', 'Invalid token');

      if (!(allowed as readonly Role[]).includes(identity.role as Role)) {
        return err(reply, 403, 'forbidden', 'Insufficient role');
      }

      (req as AuthenticatedRequest).auth = identity;
    };
  };

  const getAuth = (req: FastifyRequest) => (req as AuthenticatedRequest).auth;

  const hasProjectAccess = (identity: AuthInfo, projectId: string): boolean =>
    identity.role === 'admin' || identity.projectId === projectId;

  const requireProjectAccess = (identity: AuthInfo, projectId: string, reply: FastifyReply): boolean => {
    if (hasProjectAccess(identity, projectId)) return true;
    err(reply, 403, 'forbidden', 'Token is not scoped to this project');
    return false;
  };

  return {
    auth,
    getAuth,
    requireProjectAccess,
  };
}
