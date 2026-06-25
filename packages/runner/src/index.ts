import { resolve } from 'node:path';

import { LEASE_TTL_SECONDS, loadConfig } from './config.js';
import { ApiClient } from './api.js';
import { executeRun } from './run.js';

async function main(): Promise<void> {
  const configPath = resolve(process.argv[2] ?? './runner.yaml');
  let config = loadConfig(configPath);

  const api = new ApiClient(config.url, config.token);

  let running = 0;
  let stopping = false;
  const activeRuns = new Map<string, AbortController>();

  function handleSignal() {
    console.log('[runner] Stopping after current run(s) complete...');
    stopping = true;
    for (const controller of activeRuns.values()) {
      controller.abort();
    }
  }

  process.on('SIGINT', handleSignal);
  process.on('SIGTERM', handleSignal);

  while (!stopping) {
    if (running < config.max_parallel) {
      try {
        const pending = await api.listPendingRuns();

        for (const run of pending) {
          if (running >= config.max_parallel) break;
          if (stopping) break;

          // Skip workflows this runner doesn't handle
          if (!config.workflows[run.workflow]) continue;

          // Try to start the run (409 = another runner won)
          const { started } = await api.startRun(run.id, config.worker);
          if (!started) continue;

          if (!run.task.projectId) {
            await api.finishRun(run.id, {
              worker: config.worker,
              status: 'failed',
              error: 'run task is missing projectId',
            });
            continue;
          }

          // Claim the task lease
          try {
            await api.claimProjectTask(run.task.projectId, run.task.key, config.worker, LEASE_TTL_SECONDS, 'daemon');
          } catch (err) {
            console.error(`[runner] Failed to claim task ${run.task.key}:`, err);
            // Release run finish as failed since we can't proceed without the lease
            await api.finishRun(run.id, {
              worker: config.worker,
              status: 'failed',
              error: `lease claim failed`,
            });
            continue;
          }

          running++;
          const controller = new AbortController();
          activeRuns.set(run.id, controller);
          executeRun(api, config, run, controller.signal).finally(() => {
            activeRuns.delete(run.id);
            running--;
          });
        }
      } catch (err) {
        console.error('[runner] Poll error:', err);
      }
    }

    // Wait for poll interval (or bail if stopping with nothing running)
    if (stopping && running === 0) break;

    await new Promise<void>((resolve) =>
      setTimeout(resolve, config.poll_interval_seconds * 1000),
    );

    // Reload config token from env on each poll (AGENTBOARD_TOKEN may rotate)
    if (process.env.AGENTBOARD_TOKEN) {
      config = { ...config, token: process.env.AGENTBOARD_TOKEN };
    }
  }

  // Wait for any in-flight runs to complete
  while (running > 0) {
    await new Promise<void>((resolve) => setTimeout(resolve, 500));
  }

  console.log('[runner] Stopped.');
}

main().catch((err) => {
  console.error('[runner] Fatal:', err);
  process.exit(1);
});
