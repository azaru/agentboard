import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Pool } from 'pg';
import { createPool } from '@agentboard/core/infra';
import { processDueProductResetOutboxJobs } from './productResetOutbox.js';

export interface StandaloneOutboxWorker {
  runOnce: () => Promise<void>;
  stop: () => Promise<void>;
}

type ProductResetOutboxProcessor = (pool: Pool) => Promise<unknown>;

export function parseOutboxPollMs(value: string | undefined, defaultMs = 30_000): number {
  if (value === undefined || value.trim() === '') return defaultMs;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error('AGENTBOARD_OUTBOX_POLL_MS must be a positive integer for the outbox worker');
  }
  return parsed;
}

export function isDirectEntrypoint(metaUrl: string, argvEntry: string | undefined): boolean {
  return argvEntry !== undefined && metaUrl === pathToFileURL(resolve(argvEntry)).href;
}

export function startStandaloneOutboxWorker(input: {
  pool?: Pool;
  pollMs?: number;
  runImmediately?: boolean;
  process?: ProductResetOutboxProcessor;
  logger?: Pick<Console, 'error' | 'log'>;
} = {}): StandaloneOutboxWorker {
  const ownsPool = input.pool === undefined;
  const pool = input.pool ?? createPool();
  const process = input.process ?? processDueProductResetOutboxJobs;
  const logger = input.logger ?? console;
  const intervalMs = input.pollMs ?? 30_000;
  let running = false;

  const runOnce = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      await process(pool);
    } catch (error) {
      logger.error('product-reset outbox worker failed', error);
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => {
    void runOnce();
  }, intervalMs);
  timer.unref?.();
  if (input.runImmediately !== false) void runOnce();

  return {
    runOnce,
    stop: async () => {
      clearInterval(timer);
      if (ownsPool) await pool.end();
    },
  };
}

export async function runOutboxWorkerFromEnv(): Promise<void> {
  const pollMs = parseOutboxPollMs(process.env['AGENTBOARD_OUTBOX_POLL_MS']);
  const worker = startStandaloneOutboxWorker({ pollMs });
  console.log(`agentboard outbox worker polling every ${pollMs}ms`);

  const shutdown = async () => {
    await worker.stop();
  };

  process.once('SIGINT', () => {
    void shutdown().finally(() => process.exit(0));
  });
  process.once('SIGTERM', () => {
    void shutdown().finally(() => process.exit(0));
  });
}

if (isDirectEntrypoint(import.meta.url, process.argv[1])) {
  runOutboxWorkerFromEnv().catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
}
