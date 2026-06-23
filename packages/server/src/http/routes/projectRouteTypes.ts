import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AuthInfo } from '../auth.js';

export type AuthPreHandlerFactory = (
  routeKey: string,
  allowQueryToken?: boolean
) => (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

export type GetAuth = (req: FastifyRequest) => AuthInfo;

export type RequireProjectAccess = (
  identity: AuthInfo,
  projectId: string,
  reply: FastifyReply
) => boolean;

export type ProcessPublishJobRefs = (
  projectId: string,
  refs: Array<{ provider: string; integrationId: string }>,
  eventContext?: { runId?: string; actor?: string }
) => Promise<void>;
