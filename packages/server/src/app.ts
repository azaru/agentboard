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
  const {
    auth,
    getAuth,
    requireProjectAccess,
    requireRunAccess,
  } = createAuthHelpers(pool);
  const { processCommentMirrorJobRefs, processPublishJobRefs } = createApplicationEffects(pool);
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
    processPublishJobRefs,
  });
  registerProjectRoutes(fastify, {
    pool,
    auth,
    getAuth,
    requireProjectAccess,
    processPublishJobRefs,
    commentAdapters,
    processCommentMirrorJobRefs,
  });

  registerEventRoutes(fastify, { pool, auth });
  await registerStaticUi(fastify);

  return fastify;
}
