import { createPool } from '@agentboard/core/infra';
import { buildServer } from './app.js';

const port = parseInt(process.env['PORT'] ?? '4000', 10);
const pool = createPool();

const fastify = await buildServer({ pool });

const shutdown = async () => {
  await fastify.close();
  await pool.end();
};

process.once('SIGINT', () => {
  void shutdown().finally(() => process.exit(0));
});
process.once('SIGTERM', () => {
  void shutdown().finally(() => process.exit(0));
});

try {
  await fastify.listen({ port, host: '0.0.0.0' });
  console.log(`agentboard server listening on port ${port}`);
} catch (err) {
  console.error(err);
  process.exit(1);
}
