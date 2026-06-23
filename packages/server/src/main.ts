import { createPool } from '@agentboard/core';
import { buildServer } from './app.js';
import { createApplicationEffects } from './applicationEffects.js';
import { startOutboxScheduler } from './outboxScheduler.js';

const port = parseInt(process.env['PORT'] ?? '4000', 10);
const outboxPollMs = parseInt(process.env['AGENTBOARD_OUTBOX_POLL_MS'] ?? '30000', 10);
const pool = createPool();

const fastify = await buildServer({ pool });
const outboxScheduler = Number.isFinite(outboxPollMs) && outboxPollMs > 0
  ? startOutboxScheduler(createApplicationEffects(pool), { intervalMs: outboxPollMs })
  : null;

const shutdown = async () => {
  outboxScheduler?.stop();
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
