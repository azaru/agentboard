import { describe, expect, it } from 'vitest';
import { computeSignature } from './index.js';

describe('computeSignature', () => {
  it('creates GitHub sha256 webhook signatures', () => {
    expect(computeSignature('secret', '{"ok":true}')).toMatch(/^sha256=[a-f0-9]{64}$/);
  });
});
