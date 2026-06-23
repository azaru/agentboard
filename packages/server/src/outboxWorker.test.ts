import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { isDirectEntrypoint, parseOutboxPollMs } from './outboxWorker.js';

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
});
