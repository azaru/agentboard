import type { FastifyReply } from 'fastify';
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@agentboard/core';

export function err(reply: FastifyReply, status: number, code: string, message: string) {
  return reply.code(status).send({ error: { code, message } });
}

export function mapError(e: unknown, reply: FastifyReply): unknown {
  if (e instanceof NotFoundError) return err(reply, 404, 'not_found', e.message);
  if (e instanceof ConflictError) return err(reply, 409, 'conflict', e.message);
  if (e instanceof ValidationError) return err(reply, 422, 'validation_failed', e.message);
  throw e;
}
