import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AuthInfo, AuthPreHandlerFactory } from '../auth.js';

export type { AuthPreHandlerFactory } from '../auth.js';

export type GetAuth = (req: FastifyRequest) => AuthInfo;

export type RequireProjectAccess = (
  identity: AuthInfo,
  projectId: string,
  reply: FastifyReply
) => boolean;
