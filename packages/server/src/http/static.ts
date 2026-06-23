import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export async function registerStaticUi(app: FastifyInstance): Promise<void> {
  const publicDir = path.resolve(__dirname, '..', '..', 'public');
  app.get('/ui', async (_req, reply) => reply.redirect('/ui/'));
  await app.register(fastifyStatic, {
    root: publicDir,
    prefix: '/ui',
    decorateReply: false,
    setHeaders: (res) => {
      res.setHeader('Cache-Control', 'no-store');
    },
  });
}
