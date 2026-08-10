import Fastify from 'fastify';
import type { Pool } from 'pg';
import { commentMirrorPlanners } from './adapters/commentMirrorPlanners.js';
import { adaptersWithCapability } from './adapters/registry.js';
import { createAuthHelpers } from './http/auth.js';
import { registerAdapterRoutes } from './http/routes/adapters.js';
import { registerEventRoutes } from './http/routes/events.js';
import { createProductResetHttpService } from './http/productResetServiceImpl.js';
import { registerProjectRoutes } from './http/routes/projects.js';
import { registerProductResetRoutes } from './http/routes/productReset.js';
import { registerRunRoutes } from './http/routes/runs.js';
import { registerStaticUi } from './http/static.js';
import type { ProductResetHttpService } from './http/productResetService.js';

export interface ServerOpts {
  pool: Pool;
  /**
   * Public origin used to build the stable collaborative-edit workspace link.
   * The composition root requires this explicitly so deployments cannot
   * accidentally publish links to an internal or guessed address.
   */
  workspaceBaseUrl: string;
  /** Test seam for the built typed UI; production uses packages/web/dist. */
  uiRoot?: string;
  /**
   * Disable only the static UI registration for server-only tests. The
   * production composition defaults to true, so a missing web build remains
   * an explicit startup error rather than silently serving the legacy UI.
   */
  serveUi?: boolean;
  /** Test seam for the HTTP boundary; production composes the PostgreSQL service. */
  productResetService?: ProductResetHttpService;
}

function validateWorkspaceBaseUrl(value: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error('workspaceBaseUrl must be an absolute HTTP(S) URL');
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('workspaceBaseUrl must be an absolute HTTP(S) URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('workspaceBaseUrl must be an absolute HTTP(S) URL');
  }
  return value;
}

export async function buildServer(opts: ServerOpts) {
  const { pool } = opts;
  const workspaceBaseUrl = validateWorkspaceBaseUrl(opts.workspaceBaseUrl);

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
    requireProductResetProjectAccess,
    requireRunAccess,
  } = createAuthHelpers(pool);
  const commentPlanners = commentMirrorPlanners(adaptersWithCapability('comments'));
  const productResetService = opts.productResetService ?? createProductResetHttpService({
    pool,
    workspaceBaseUrl,
  });

  // ---- Health ----
  fastify.get('/health', async () => ({ ok: true }));

  await registerAdapterRoutes(fastify, { pool, auth });
  registerRunRoutes(fastify, {
    pool,
    auth,
    getAuth,
    requireRunAccess,
    commentPlanners,
  });
  registerProjectRoutes(fastify, {
    pool,
    auth,
    getAuth,
    requireProjectAccess,
    commentPlanners,
  });

  registerProductResetRoutes(fastify, {
    service: productResetService,
    auth,
    getAuth,
    requireProductResetProjectAccess,
  });

  registerEventRoutes(fastify, { pool, auth, getAuth });
  if (opts.serveUi !== false) {
    await registerStaticUi(fastify, { uiRoot: opts.uiRoot });
  }

  return fastify;
}
