import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import {
  listEvents,
  type EventRow,
} from '@agentboard/core';

type AuthPreHandlerFactory = (
  routeKey: string,
  allowQueryToken?: boolean
) => (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

export function registerEventRoutes(
  app: FastifyInstance,
  input: {
    pool: Pool;
    auth: AuthPreHandlerFactory;
  }
): void {
  const { pool, auth } = input;

  app.get('/v1/events', { preHandler: auth('events:list') }, async (req) => {
    const q = req.query as { since?: string; task?: string; type?: string };
    return listEvents(pool, { sinceId: q.since, taskId: q.task, type: q.type, limit: 500 });
  });

  app.get('/v1/events/stream', { preHandler: auth('events:stream', true) }, async (req, reply) => {
    const q = req.query as { since?: string; task?: string; type?: string };

    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });

    let lastId: string | undefined = q.since;
    let closed = false;

    const writeRow = (row: EventRow) => {
      reply.raw.write(`id: ${row.id}\ndata: ${JSON.stringify(row)}\n\n`);
      lastId = row.id;
    };

    if (lastId !== undefined) {
      try {
        const rows = await listEvents(pool, { sinceId: lastId, taskId: q.task, type: q.type, limit: 500 });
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
        const rows = await listEvents(pool, { sinceId: lastId, taskId: q.task, type: q.type, limit: 500 });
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
