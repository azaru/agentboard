import { createPool } from '@agentboard/core';
import { buildServer } from './app.js';
import { createApplicationEffects } from './applicationEffects.js';
import { startOutboxScheduler } from './outboxScheduler.js';

const port = parseInt(process.env['PORT'] ?? '4000', 10);
const outboxPollMs = parseInt(process.env['AGENTBOARD_OUTBOX_POLL_MS'] ?? '30000', 10);
const pool = createPool();

const fastify = await buildServer({ pool });
const embeddedOutbox = Number.isFinite(outboxPollMs) && outboxPollMs > 0;
const outboxScheduler = embeddedOutbox
  ? startOutboxScheduler(createApplicationEffects(pool), { intervalMs: outboxPollMs })
  : null;

if (embeddedOutbox) {
  console.log(
    `agentboard outbox: in-process scheduler enabled (every ${outboxPollMs}ms). ` +
      'For production, set AGENTBOARD_OUTBOX_POLL_MS=0 here and run `pnpm outbox-worker` instead.'
  );
} else {
  // The embedded scheduler is off: a dedicated `pnpm outbox-worker` MUST be running,
  // otherwise post-commit effects (comment mirror, artifact publish, PR open) are never
  // delivered and AgentBoard silently diverges from the external systems (tech debt).
  console.warn(
    'agentboard outbox: in-process scheduler DISABLED — a dedicated `pnpm outbox-worker` ' +
      'MUST be running or external effects (comments, artifacts, PRs) will never be delivered.'
  );
}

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
