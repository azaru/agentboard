import { resolve } from 'node:path';

import { loadConfig } from './config.js';
import { ApiClient } from './api.js';
import { pollRunnerOnce } from './loop.js';
import { executeRun } from './run.js';

async function main(): Promise<void> {
  const configPath = resolve(process.argv[2] ?? './runner.yaml');
  let config = loadConfig(configPath);

  const api = new ApiClient(config.url, config.token);

  const state = {
    running: 0,
    stopping: false,
    activeRuns: new Map<string, AbortController>(),
  };

  function handleSignal() {
    console.log('[runner] Stopping after current run(s) complete...');
    state.stopping = true;
    for (const controller of state.activeRuns.values()) {
      controller.abort();
    }
  }

  process.on('SIGINT', handleSignal);
  process.on('SIGTERM', handleSignal);

  while (!state.stopping) {
    if (state.running < config.max_parallel) {
      try {
        await pollRunnerOnce(api, config, state, executeRun);
      } catch (err) {
        console.error('[runner] Poll error:', err);
      }
    }

    // Wait for poll interval (or bail if stopping with nothing running)
    if (state.stopping && state.running === 0) break;

    await new Promise<void>((resolve) =>
      setTimeout(resolve, config.poll_interval_seconds * 1000),
    );

    // Reload config token from env on each poll (AGENTBOARD_TOKEN may rotate)
    if (process.env.AGENTBOARD_TOKEN) {
      config = { ...config, token: process.env.AGENTBOARD_TOKEN };
    }
  }

  // Wait for any in-flight runs to complete
  while (state.running > 0) {
    await new Promise<void>((resolve) => setTimeout(resolve, 500));
  }

  console.log('[runner] Stopped.');
}

main().catch((err) => {
  console.error('[runner] Fatal:', err);
  process.exit(1);
});
