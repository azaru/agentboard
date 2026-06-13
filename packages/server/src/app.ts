import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyRequest, type FastifyReply } from 'fastify';
import fastifyStatic from '@fastify/static';
import type { Pool } from 'pg';
import {
  verifyToken,
  applyBoardConfig,
  getBoard,
  listBoards,
  createTask,
  getTask,
  listTasks,
  moveTask,
  claimTask,
  claimNext,
  releaseTask,
  completeTask,
  getContext,
  attachContext,
  addComment,
  listComments,
  createRun,
  getRun,
  listRuns,
  startRun,
  finishRun,
  listEvents,
  appendEvent,
  NotFoundError,
  ConflictError,
  InvalidTransitionError,
  ValidationError,
  MigrationNeededError,
  parseConfig,
  type EventRow,
  type RunStatus,
} from '@agentboard/core';
import jiraPlugin, { mirrorComment } from '@agentboard/adapter-jira';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ------------------------------------------------------------
// Error helpers
// ------------------------------------------------------------

function err(reply: FastifyReply, status: number, code: string, message: string) {
  return reply.code(status).send({ error: { code, message } });
}

function mapError(e: unknown, reply: FastifyReply): unknown {
  if (e instanceof NotFoundError) return err(reply, 404, 'not_found', e.message);
  if (e instanceof ConflictError) return err(reply, 409, 'conflict', e.message);
  if (e instanceof InvalidTransitionError) return err(reply, 422, 'invalid_transition', e.message);
  if (e instanceof ValidationError) return err(reply, 422, 'validation_failed', e.message);
  if (e instanceof MigrationNeededError) {
    return reply.code(422).send({
      error: { code: 'migration_needed', message: e.message, orphaned_states: e.orphanedStates },
    });
  }
  throw e;
}

// ------------------------------------------------------------
// Role-based access
// ------------------------------------------------------------

type Role = 'admin' | 'worker' | 'adapter';
type AuthInfo = { id: string; name: string; role: string };

// route key → allowed roles (admin always implied)
const ALLOWED: Record<string, Role[]> = {
  'boards:apply': ['admin'],
  'boards:validate': ['admin', 'worker', 'adapter'],
  'boards:list': ['admin', 'worker', 'adapter'],
  'boards:get': ['admin', 'worker', 'adapter'],
  'tasks:create': ['admin', 'adapter'],
  'tasks:list': ['admin', 'worker', 'adapter'],
  'tasks:get': ['admin', 'worker', 'adapter'],
  'tasks:context:get': ['admin', 'worker', 'adapter'],
  'tasks:move': ['admin', 'worker', 'adapter'],
  'tasks:claim': ['admin', 'worker'],
  'tasks:release': ['admin', 'worker'],
  'tasks:done': ['admin', 'worker'],
  'tasks:comments:post': ['admin', 'worker', 'adapter'],
  'tasks:comments:list': ['admin', 'worker', 'adapter'],
  'tasks:context:post': ['admin', 'worker', 'adapter'],
  'tasks:runs:post': ['admin', 'worker'],
  'queues:next': ['admin', 'worker'],
  'runs:list': ['admin', 'worker', 'adapter'],
  'runs:get': ['admin', 'worker', 'adapter'],
  'runs:start': ['admin', 'worker'],
  'runs:finish': ['admin', 'worker'],
  'events:list': ['admin', 'worker', 'adapter'],
  'events:stream': ['admin', 'worker', 'adapter'],
};

export interface ServerOpts {
  pool: Pool;
}

export async function buildServer(opts: ServerOpts) {
  const { pool } = opts;

  const fastify = Fastify({ logger: false });

  // Pre-handler factory: verify bearer (or ?token for SSE), enforce role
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

    (req as FastifyRequest & { auth: AuthInfo }).auth = identity;
  };

  const getAuth = (req: FastifyRequest) =>
    (req as FastifyRequest & { auth: AuthInfo }).auth;

  // ---- Health ----
  fastify.get('/health', async () => ({ ok: true }));

  // ---- Boards ----
  fastify.post('/v1/boards/apply', { preHandler: auth('boards:apply') }, async (req, reply) => {
    const body = req.body as { yaml?: unknown; migrate?: unknown };
    if (typeof body?.yaml !== 'string') return err(reply, 400, 'bad_request', 'yaml is required');
    const migrateMap =
      body.migrate !== null &&
      typeof body.migrate === 'object' &&
      !Array.isArray(body.migrate)
        ? (body.migrate as Record<string, string>)
        : undefined;
    try {
      const result = await applyBoardConfig(pool, body.yaml, migrateMap);
      return reply.send(result);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  fastify.post('/v1/boards/validate', { preHandler: auth('boards:validate') }, async (req, reply) => {
    const body = req.body as { yaml?: unknown };
    if (typeof body?.yaml !== 'string') return err(reply, 400, 'bad_request', 'yaml is required');
    return parseConfig(body.yaml);
  });

  fastify.get('/v1/boards', { preHandler: auth('boards:list') }, async () => listBoards(pool));

  fastify.get('/v1/boards/:name', { preHandler: auth('boards:get') }, async (req, reply) => {
    const { name } = req.params as { name: string };
    const board = await getBoard(pool, name);
    if (!board) return err(reply, 404, 'not_found', `Board '${name}' not found`);
    return board;
  });

  // ---- Tasks ----
  fastify.post('/v1/tasks', { preHandler: auth('tasks:create') }, async (req, reply) => {
    const b = req.body as {
      board?: unknown; title?: unknown; description?: unknown; state?: unknown;
      external_provider?: unknown; external_id?: unknown;
    };
    if (typeof b?.board !== 'string' || typeof b?.title !== 'string') {
      return err(reply, 400, 'bad_request', 'board and title are required');
    }
    try {
      const task = await createTask(pool, {
        board: b.board,
        title: b.title,
        description: typeof b.description === 'string' ? b.description : undefined,
        state: typeof b.state === 'string' ? b.state : undefined,
        externalProvider: typeof b.external_provider === 'string' ? b.external_provider : undefined,
        externalId: typeof b.external_id === 'string' ? b.external_id : undefined,
        actor: getAuth(req).name,
      });
      return reply.code(201).send(task);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  fastify.get('/v1/tasks', { preHandler: auth('tasks:list') }, async (req) => {
    const q = req.query as { board?: string; state?: string; claimed?: string };
    return listTasks(pool, { board: q.board, state: q.state, claimedBy: q.claimed });
  });

  fastify.get('/v1/tasks/:key', { preHandler: auth('tasks:get') }, async (req, reply) => {
    const { key } = req.params as { key: string };
    const task = await getTask(pool, key);
    if (!task) return err(reply, 404, 'not_found', `Task '${key}' not found`);
    const [context, runs] = await Promise.all([
      getContext(pool, key),
      listRuns(pool, { taskKey: key, limit: 5 }),
    ]);
    return { ...task, context, runs };
  });

  fastify.get('/v1/tasks/:key/context', { preHandler: auth('tasks:context:get') }, async (req, reply) => {
    const { key } = req.params as { key: string };
    try {
      const docs = await getContext(pool, key);
      return { docs };
    } catch (e) {
      return mapError(e, reply);
    }
  });

  fastify.post('/v1/tasks/:key/move', { preHandler: auth('tasks:move') }, async (req, reply) => {
    const { key } = req.params as { key: string };
    const b = req.body as { to?: unknown; actor?: unknown };
    if (typeof b?.to !== 'string') return err(reply, 400, 'bad_request', 'to is required');
    const actor = typeof b.actor === 'string' ? b.actor : getAuth(req).name;
    try {
      return await moveTask(pool, key, b.to, actor);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  fastify.post('/v1/tasks/:key/claim', { preHandler: auth('tasks:claim') }, async (req, reply) => {
    const { key } = req.params as { key: string };
    const b = req.body as { worker?: unknown; ttl_seconds?: unknown };
    if (typeof b?.worker !== 'string') return err(reply, 400, 'bad_request', 'worker is required');
    try {
      return await claimTask(pool, key, b.worker, typeof b.ttl_seconds === 'number' ? b.ttl_seconds : undefined);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  fastify.post('/v1/tasks/:key/release', { preHandler: auth('tasks:release') }, async (req, reply) => {
    const { key } = req.params as { key: string };
    const b = req.body as { worker?: unknown };
    if (typeof b?.worker !== 'string') return err(reply, 400, 'bad_request', 'worker is required');
    try {
      return await releaseTask(pool, key, b.worker);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  fastify.post('/v1/tasks/:key/done', { preHandler: auth('tasks:done') }, async (req, reply) => {
    const { key } = req.params as { key: string };
    const b = req.body as { worker?: unknown; output?: unknown };
    const actor = typeof b?.worker === 'string' ? b.worker : getAuth(req).name;
    try {
      return await completeTask(pool, key, actor, b?.output);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  fastify.get('/v1/tasks/:key/comments', { preHandler: auth('tasks:comments:list') }, async (req, reply) => {
    const { key } = req.params as { key: string };
    try {
      return await listComments(pool, key);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  fastify.post('/v1/tasks/:key/comments', { preHandler: auth('tasks:comments:post') }, async (req, reply) => {
    const { key } = req.params as { key: string };
    const b = req.body as { author?: unknown; body?: unknown; external_id?: unknown };
    if (typeof b?.author !== 'string' || typeof b?.body !== 'string') {
      return err(reply, 400, 'bad_request', 'author and body are required');
    }
    try {
      const comment = await addComment(pool, key, {
        author: b.author,
        body: b.body,
        externalId: typeof b.external_id === 'string' ? b.external_id : undefined,
      });
      if (comment === null) return reply.code(200).send({ duplicate: true });

      // Mirror to Jira if task is jira-linked and author is not the jira adapter
      const task = await getTask(pool, key);
      if (task?.externalProvider === 'jira' && b.author !== 'jira' && b.author !== 'jira-adapter') {
        mirrorComment(task, b.author, b.body).catch(async (mirrorErr: unknown) => {
          try {
            await appendEvent(pool, {
              type: 'comment.mirror_failed',
              taskId: task.id,
              actor: 'system',
              payload: { error: String(mirrorErr) },
            });
          } catch {
            // best-effort
          }
        });
      }

      return reply.code(201).send(comment);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  fastify.post('/v1/tasks/:key/context', { preHandler: auth('tasks:context:post') }, async (req, reply) => {
    const { key } = req.params as { key: string };
    const b = req.body as { name?: unknown; content?: unknown; created_by?: unknown };
    if (
      typeof b?.name !== 'string' ||
      typeof b?.content !== 'string' ||
      typeof b?.created_by !== 'string'
    ) {
      return err(reply, 400, 'bad_request', 'name, content, and created_by are required');
    }
    try {
      const doc = await attachContext(pool, key, { name: b.name, content: b.content, createdBy: b.created_by });
      return reply.code(201).send(doc);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  fastify.post('/v1/tasks/:key/runs', { preHandler: auth('tasks:runs:post') }, async (req, reply) => {
    const { key } = req.params as { key: string };
    const b = req.body as { workflow?: unknown; workflow_config?: unknown };
    if (typeof b?.workflow !== 'string') return err(reply, 400, 'bad_request', 'workflow is required');
    try {
      const run = await createRun(pool, {
        taskKey: key,
        workflow: b.workflow,
        workflowConfig: b.workflow_config,
      });
      if (run === null) return err(reply, 409, 'conflict', 'Duplicate run (dedup)');
      return reply.code(201).send(run);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  // ---- Queues ----
  fastify.post('/v1/queues/:state/next', { preHandler: auth('queues:next') }, async (req, reply) => {
    const { state } = req.params as { state: string };
    const b = req.body as { board?: unknown; worker?: unknown; ttl_seconds?: unknown };
    if (typeof b?.board !== 'string' || typeof b?.worker !== 'string') {
      return err(reply, 400, 'bad_request', 'board and worker are required');
    }
    try {
      const task = await claimNext(
        pool, b.board, state, b.worker,
        typeof b.ttl_seconds === 'number' ? b.ttl_seconds : undefined
      );
      if (task === null) return reply.code(204).send();
      return reply.code(200).send(task);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  // ---- Runs ----
  fastify.get('/v1/runs', { preHandler: auth('runs:list') }, async (req) => {
    const q = req.query as { status?: string; workflow?: string; task?: string };
    return listRuns(pool, {
      status: q.status as RunStatus | undefined,
      workflow: q.workflow,
      taskKey: q.task,
    });
  });

  fastify.get('/v1/runs/:id', { preHandler: auth('runs:get') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const run = await getRun(pool, id);
    if (!run) return err(reply, 404, 'not_found', `Run '${id}' not found`);
    return run;
  });

  fastify.post('/v1/runs/:id/start', { preHandler: auth('runs:start') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const b = req.body as { worker?: unknown };
    if (typeof b?.worker !== 'string') return err(reply, 400, 'bad_request', 'worker is required');
    try {
      return await startRun(pool, id, b.worker);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  fastify.post('/v1/runs/:id/finish', { preHandler: auth('runs:finish') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const b = req.body as { status?: unknown; output?: unknown; error?: unknown };
    const valid = ['succeeded', 'failed', 'waiting_on_human'] as const;
    if (!valid.includes(b?.status as typeof valid[number])) {
      return err(reply, 400, 'bad_request', 'status must be succeeded, failed, or waiting_on_human');
    }
    try {
      return await finishRun(pool, id, {
        status: b.status as 'succeeded' | 'failed' | 'waiting_on_human',
        output: b.output,
        error: typeof b.error === 'string' ? b.error : undefined,
      });
    } catch (e) {
      return mapError(e, reply);
    }
  });

  // ---- Events (JSON) ----
  fastify.get('/v1/events', { preHandler: auth('events:list') }, async (req) => {
    const q = req.query as { since?: string; task?: string; type?: string };
    return listEvents(pool, { sinceId: q.since, taskId: q.task, type: q.type, limit: 500 });
  });

  // ---- Events (SSE stream) ----
  fastify.get('/v1/events/stream', { preHandler: auth('events:stream', true) }, async (req, reply) => {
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

    // Backfill
    if (lastId !== undefined) {
      try {
        const rows = await listEvents(pool, { sinceId: lastId, taskId: q.task, type: q.type, limit: 500 });
        for (const row of rows) {
          if (closed) break;
          writeRow(row);
        }
      } catch { /* best-effort */ }
    }

    // Detect inject/test environment: no real socket means we should end immediately after backfill.
    // In real HTTP connections, we poll until the client disconnects.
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

  // ---- Jira adapter plugin ----
  await fastify.register(jiraPlugin, { pool });

  // ---- Static UI ----
  const publicDir = path.resolve(__dirname, '..', 'public');
  await fastify.register(fastifyStatic, {
    root: publicDir,
    prefix: '/ui',
    decorateReply: false,
  });

  return fastify;
}
