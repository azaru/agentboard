import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import {
  ProjectEventsQuerySchema,
  type ProjectEventsQuery,
} from '@agentboard/contracts';
import {
  getProject,
  listEvents,
  type EventRow,
} from '@agentboard/core';
import type { AuthInfo } from '../auth.js';
import type { AuthPreHandlerFactory } from './projectRouteTypes.js';
import { err } from '../errors.js';
import {
  toProjectEventDto,
  toProjectEventDtos,
} from '../presenters/projectEvents.js';

type GetAuth = (req: FastifyRequest) => AuthInfo;

export function registerEventRoutes(
  app: FastifyInstance,
  input: {
    pool: Pool;
    auth: AuthPreHandlerFactory;
    getAuth: GetAuth;
  }
): void {
  const { pool, auth, getAuth } = input;

  app.get('/v1/events', { preHandler: auth('events:list') }, async (req, reply) => {
    const q = parseEventQuery(req, reply);
    if (!q) return;
    const projectId = await resolveEventProjectFilter(pool, getAuth(req), q.project, q.task, reply);
    if (projectId === false) return;
    const events = await listEvents(pool, { sinceId: q.since, taskKey: q.task, projectId, type: q.type, limit: 500 });
    return toProjectEventDtos(events);
  });

  app.get('/v1/events/stream', { preHandler: auth('events:stream', true) }, async (req, reply) => {
    const q = parseEventQuery(req, reply);
    if (!q) return;
    const projectId = await resolveEventProjectFilter(pool, getAuth(req), q.project, q.task, reply);
    if (projectId === false) return;

    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });

    let lastId: string | undefined = q.since;
    let closed = false;

    const writeRow = (row: EventRow) => {
      const event = toProjectEventDto(row);
      reply.raw.write(`id: ${event.id}\ndata: ${JSON.stringify(event)}\n\n`);
      lastId = event.id;
    };

    if (lastId !== undefined) {
      try {
        const rows = await listEvents(pool, { sinceId: lastId, taskKey: q.task, projectId, type: q.type, limit: 500 });
        for (const row of rows) {
          if (closed) break;
          writeRow(row);
        }
      } catch { /* best-effort */ }
    }

    const isInjectMode = !req.raw.socket || (req.raw.socket as unknown as { writable?: boolean }).writable === undefined;
    if (isInjectMode) {
      reply.raw.end();
      return;
    }

    const pollTimer = setInterval(async () => {
      if (closed) { clearInterval(pollTimer); return; }
      try {
        const rows = await listEvents(pool, { sinceId: lastId, taskKey: q.task, projectId, type: q.type, limit: 500 });
        for (const row of rows) {
          if (closed) break;
          writeRow(row);
        }
      } catch { /* best-effort */ }
    }, 1000);

    const hbTimer = setInterval(() => {
      if (closed) { clearInterval(hbTimer); return; }
      reply.raw.write(':hb\n\n');
    }, 25000);

    await new Promise<void>((resolve) => {
      const cleanup = () => {
        closed = true;
        clearInterval(pollTimer);
        clearInterval(hbTimer);
        reply.raw.end();
        resolve();
      };
      req.raw.on('close', cleanup);
      req.raw.socket?.on('close', cleanup);
    });
  });
}

function parseEventQuery(req: FastifyRequest, reply: FastifyReply): ProjectEventsQuery | null {
  const parsedQuery = ProjectEventsQuerySchema.safeParse(req.query ?? {});
  if (!parsedQuery.success) {
    err(reply, 400, 'bad_request', 'Invalid events query');
    return null;
  }
  return parsedQuery.data;
}

async function resolveEventProjectFilter(
  pool: Pool,
  identity: AuthInfo,
  projectIdOrSlug: string | undefined,
  taskKey: string | undefined,
  reply: FastifyReply,
): Promise<string | null | false> {
  if (identity.projectId) {
    if (projectIdOrSlug) {
      const requested = await getProject(pool, projectIdOrSlug);
      if (!requested) {
        err(reply, 404, 'not_found', `Project '${projectIdOrSlug}' not found`);
        return false;
      }
      if (requested.id !== identity.projectId) {
        err(reply, 403, 'forbidden', 'Token is not scoped to this project');
        return false;
      }
    }
    return identity.projectId;
  }

  if (!projectIdOrSlug) {
    if (taskKey) {
      err(reply, 400, 'bad_request', 'project is required when filtering events by task');
      return false;
    }
    return null;
  }
  const project = await getProject(pool, projectIdOrSlug);
  if (!project) {
    err(reply, 404, 'not_found', `Project '${projectIdOrSlug}' not found`);
    return false;
  }
  return project.id;
}
