import { describe, expect, it } from 'vitest';
import { normalizeRunUsage, outputWithNormalizedUsage } from './runUsage.js';

describe('run usage', () => {
  it('normalizes tokens, cost, latency, and source', () => {
    expect(normalizeRunUsage({
      input_tokens: 100,
      output_tokens: 50,
      cost: { amount: 0.2, currency: 'usd' },
      latency_ms: 1234,
      source: 'codex-cli',
    })).toEqual({
      tokens: { input: 100, output: 50, total: 150 },
      cost: { amount: 0.2, currency: 'USD' },
      latencyMs: 1234,
      source: 'codex-cli',
    });
  });

  it('persists normalized usage under output.usage', () => {
    expect(outputWithNormalizedUsage({ ok: true, usage: { tokens: { total: 9 } } })).toEqual({
      output: {
        ok: true,
        usage: { tokens: { total: 9 } },
      },
      usage: { tokens: { total: 9 } },
    });
  });

  it('rejects invalid usage', () => {
    expect(() => normalizeRunUsage({
      cost: { amount: 1 },
      latencyMs: -1,
    })).toThrow(/invalid run usage/);
  });
});
