import type { FastifyReply } from 'fastify';
import {
  ConflictError,
  ClaimConflictError,
  InvalidTransitionError,
  MigrationNeededError,
  NotFoundError,
  UnsupportedCapabilityError,
  ValidationError,
} from '@agentboard/core';

export function err(reply: FastifyReply, status: number, code: string, message: string) {
  return reply.code(status).send({ error: { code, message } });
}

export function mapError(e: unknown, reply: FastifyReply): unknown {
  if (e instanceof NotFoundError) return err(reply, 404, 'not_found', e.message);
  if (e instanceof ClaimConflictError) return err(reply, 409, e.code, e.message);
  if (e instanceof ConflictError) return err(reply, 409, 'conflict', e.message);
  if (e instanceof InvalidTransitionError) return err(reply, 422, 'invalid_transition', e.message);
  if (e instanceof UnsupportedCapabilityError) return err(reply, 400, 'bad_request', e.message);
  if (e instanceof ValidationError) return err(reply, 422, 'validation_failed', e.message);
  if (e instanceof MigrationNeededError) {
    return reply.code(422).send({
      error: { code: 'migration_needed', message: e.message, orphaned_states: e.orphanedStates },
    });
  }
  throw e;
}
