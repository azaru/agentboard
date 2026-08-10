import { resolve } from 'node:path';

import { AgentBoardApiClient } from '@agentboard/api-client';

import {
  loadProductResetPairingConfig,
  loadProductResetRunnerConfig,
} from './config.js';
import { exchangeProductResetRunnerPairing } from './pairing.js';
import { runProductResetOnce } from './runner.js';

export async function runProductResetRunner(configPath = './runner-product-reset.yaml'): Promise<void> {
  const config = loadProductResetRunnerConfig(resolve(configPath));
  const api = new AgentBoardApiClient(config.url, config.token);
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);

  try {
    while (!controller.signal.aborted) {
      try {
        await runProductResetOnce(api, config, controller.signal);
      } catch {
        // Keep polling after a provider/registration failure without logging
        // API bodies, leases, paths or credentials.
      }
      if (controller.signal.aborted) break;
      await delay(config.pollSeconds * 1_000, controller.signal);
    }
  } finally {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
  }
}

export async function pairProductResetRunner(
  configPath: string,
  pairingCode: string,
): Promise<{ runnerId: string; runnerKey: string; runnerToken: string }> {
  const config = loadProductResetPairingConfig(resolve(configPath));
  const api = new AgentBoardApiClient(config.url);
  return exchangeProductResetRunnerPairing(api, {
    pairingCode,
    runnerKey: config.runnerKey,
    name: config.runnerName,
    runnerVersion: config.runnerVersion,
    protocolVersion: config.protocolVersion,
    capabilities: config.capabilities,
  });
}

async function delay(milliseconds: number, signal: AbortSignal): Promise<void> {
  await new Promise<void>((resolveDelay) => {
    const timer = setTimeout(resolveDelay, milliseconds);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      resolveDelay();
    }, { once: true });
  });
}
