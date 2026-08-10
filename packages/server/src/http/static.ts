import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance, FastifyRequest } from 'fastify';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_UI_ROOT = path.resolve(__dirname, '..', '..', '..', 'web', 'dist');

export interface StaticUiOptions {
  /**
   * Root of the built Vite application. This seam keeps the HTTP tests
   * hermetic while production continues to resolve the root from this
   * module, independently of the process working directory.
   */
  readonly uiRoot?: string;
}

function uiBuildError(uiRoot: string, reason?: unknown): Error {
  const detail = reason instanceof Error && reason.message.length > 0
    ? ` (${reason.message})`
    : '';
  return new Error(
    `AgentBoard web build is missing or invalid at ${uiRoot}; ` +
      `run "pnpm --filter @agentboard/web build" before starting the server${detail}`,
  );
}

async function assertUiBuild(uiRoot: string): Promise<void> {
  try {
    const rootStat = await fs.stat(uiRoot);
    if (!rootStat.isDirectory()) throw new Error('UI root is not a directory');
    const indexStat = await fs.stat(path.join(uiRoot, 'index.html'));
    if (!indexStat.isFile()) throw new Error('index.html is not a file');
  } catch (error) {
    throw uiBuildError(uiRoot, error);
  }
}

function decodePath(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

/**
 * Convert the wildcard route parameter to a path relative to the UI root.
 * Rejecting traversal segments before calling sendFile makes the boundary
 * explicit even if a future static-file implementation changes its own
 * normalization rules.
 */
function safeRelativePath(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const decoded = decodePath(value);
  if (decoded === null || decoded.includes('\0')) return null;
  const normalized = decoded.replaceAll('\\', '/');
  if (normalized.startsWith('/')) return null;
  const segments = normalized.split('/');
  if (segments.some(segment => segment === '..' || segment === '.')) return null;
  return segments.filter(Boolean).join(path.sep);
}

function isHashedAsset(filePath: string): boolean {
  const normalized = filePath.replaceAll(path.sep, '/');
  const fileName = path.posix.basename(normalized);
  return normalized.includes('/assets/') && /-[A-Za-z0-9_-]{8,}\.[^./]+$/.test(fileName);
}

function setUiCacheHeaders(res: { setHeader(name: string, value: string): void }, filePath: string): void {
  if (path.basename(filePath) === 'index.html') {
    res.setHeader('Cache-Control', 'no-store');
  } else if (isHashedAsset(filePath)) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  } else {
    res.setHeader('Cache-Control', 'no-store');
  }
}

export async function registerStaticUi(
  app: FastifyInstance,
  options: StaticUiOptions = {},
): Promise<void> {
  const uiRoot = path.resolve(options.uiRoot ?? DEFAULT_UI_ROOT);
  await assertUiBuild(uiRoot);

  app.get('/ui', async (_req, reply) => reply.redirect('/ui/'));

  // Register concrete files through @fastify/static so content types, HEAD,
  // range handling, and conditional requests stay delegated to the library.
  // The wildcard is intentionally disabled: the route below owns SPA
  // fallback and can therefore distinguish a missing asset from a deep link.
  await app.register(fastifyStatic, {
    root: uiRoot,
    prefix: '/ui/',
    wildcard: false,
    index: false,
    // @fastify/static otherwise emits its own `public, max-age=0` header
    // after setHeaders runs. Cache policy is owned by this boundary because
    // the SPA entry point and content-hashed assets have different lifetimes.
    cacheControl: false,
    dotfiles: 'deny',
    setHeaders: (res, filePath) => {
      setUiCacheHeaders(res, filePath);
    },
  });

  app.route({
    method: ['GET', 'HEAD'],
    url: '/ui/*',
    handler: async (request: FastifyRequest, reply) => {
      const relativePath = safeRelativePath((request.params as Record<string, unknown>)['*']);
      if (relativePath === null) return reply.callNotFound();

      if (relativePath.length > 0) {
        const candidate = path.resolve(uiRoot, relativePath);
        try {
          const stat = await fs.stat(candidate);
          if (stat.isFile()) return reply.sendFile(relativePath, uiRoot);
        } catch {
          // A missing path is a normal SPA navigation case. It is handled
          // below unless the path looks like a requested static asset.
        }

        if (path.posix.basename(relativePath).includes('.')) {
          return reply.callNotFound();
        }
      }

      return reply.sendFile('index.html', uiRoot);
    },
  });
}
