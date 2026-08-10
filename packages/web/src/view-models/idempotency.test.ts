import { describe, expect, it } from 'vitest';
import { createIdempotencyKey } from './idempotency.js';

describe('idempotency keys', () => {
  it('creates a scoped key without storing or reusing it', () => {
    expect(createIdempotencyKey('answer question', () => 'fixed-id')).toBe('answer-question-fixed-id');
  });

  it('rejects an empty scope', () => {
    expect(() => createIdempotencyKey('   ', () => 'fixed-id')).toThrow('idempotency scope');
  });
});
