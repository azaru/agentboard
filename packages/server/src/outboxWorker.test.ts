import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { isDirectEntrypoint, parseOutboxPollMs, startStandaloneOutboxWorker } from './outboxWorker.js';

describe('outbox worker entrypoint', () => {
  it('parses a positive poll interval with the production default', () => {
    expect(parseOutboxPollMs(undefined)).toBe(30_000);
    expect(parseOutboxPollMs('1500')).toBe(1500);
  });

  it('rejects disabled or invalid poll intervals in worker mode', () => {
    expect(() => parseOutboxPollMs('0')).toThrow(/positive integer/);
    expect(() => parseOutboxPollMs('not-a-number')).toThrow(/positive integer/);
  });

  it('detects direct execution without starting when imported', () => {
    const entry = resolve('packages/server/dist/outboxWorker.js');
    expect(isDirectEntrypoint(pathToFileURL(entry).href, entry)).toBe(true);
    expect(isDirectEntrypoint('file:///other/module.js', entry)).toBe(false);
  });

  it('runs the Product Reset processor and does not close a caller-owned pool', async () => {
    const pool = { end: vi.fn() } as unknown as Pool;
    const process = vi.fn(async () => undefined);
    const worker = startStandaloneOutboxWorker({
      pool,
      process,
      pollMs: 60_000,
      runImmediately: false,
    });

    await worker.runOnce();
    await worker.stop();

    expect(process).toHaveBeenCalledOnce();
    expect(process).toHaveBeenCalledWith(pool);
    expect(pool.end).not.toHaveBeenCalled();
  });
});
