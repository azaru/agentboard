import Fastify from 'fastify';
import type { Pool } from 'pg';
import { adaptersWithCapability } from './adapters/registry.js';
import { createApplicationEffects } from './applicationEffects.js';
import { createAuthHelpers } from './http/auth.js';
import { registerAdapterRoutes } from './http/routes/adapters.js';
import { registerEventRoutes } from './http/routes/events.js';
import { registerProjectRoutes } from './http/routes/projects.js';
import { registerRunRoutes } from './http/routes/runs.js';
import { registerStaticUi } from './http/static.js';

export interface ServerOpts {
  pool: Pool;
}

export async function buildServer(opts: ServerOpts) {
  const { pool } = opts;

  const fastify = Fastify({ logger: false });
  fastify.setErrorHandler((error, request, reply) => {
    const message = error instanceof Error ? error.message : String(error);
    const stack = error instanceof Error ? error.stack : undefined;
    const statusCode =
      typeof error === 'object' &&
      error !== null &&
      'statusCode' in error &&
      typeof error.statusCode === 'number'
        ? error.statusCode
        : 500;
    console.error('[agentboard] unhandled request error', {
      method: request.method,
      url: request.url,
      message,
      stack,
    });
    return reply.code(statusCode).send({
      error: {
        code: 'internal_error',
        message: message || 'Internal Server Error',
      },
    });
  });
  const {
    auth,
    getAuth,
    requireProjectAccess,
    requireRunAccess,
  } = createAuthHelpers(pool);
  const {
    processCommentMirrorJobRefs,
    processDueWorkItemTransitionJobs,
    processPublishJobRefs,
    processPrOpenJobRefs,
  } = createApplicationEffects(pool);
  const commentAdapters = adaptersWithCapability('comments');

  // ---- Health ----
  fastify.get('/health', async () => ({ ok: true }));

  await registerAdapterRoutes(fastify, { pool, auth });
  registerRunRoutes(fastify, {
    pool,
    auth,
    getAuth,
    requireRunAccess,
    commentAdapters,
    processCommentMirrorJobRefs,
    processDueWorkItemTransitionJobs,
    processPublishJobRefs,
    processPrOpenJobRefs,
  });
  registerProjectRoutes(fastify, {
    pool,
    auth,
    getAuth,
    requireProjectAccess,
    commentAdapters,
    processCommentMirrorJobRefs,
    processDueWorkItemTransitionJobs,
  });

  registerEventRoutes(fastify, { pool, auth, getAuth });
  await registerStaticUi(fastify);

  return fastify;
}
