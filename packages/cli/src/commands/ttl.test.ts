import { describe, expect, it } from 'vitest';
import { CliError } from '../client.js';
import { parseTtlSeconds } from './ttl.js';

describe('parseTtlSeconds', () => {
  it('defaults omitted TTLs and converts integer minutes to seconds', () => {
    expect(parseTtlSeconds(undefined)).toBe(3600);
    expect(parseTtlSeconds('1')).toBe(60);
    expect(parseTtlSeconds('60')).toBe(3600);
  });

  it.each(['', '   ', '0', '-1', '1.5', 'abc', 'NaN', 'Infinity'])(
    'rejects invalid TTL value %j',
    (raw) => {
      expect(() => parseTtlSeconds(raw)).toThrow(CliError);
      try {
        parseTtlSeconds(raw);
      } catch (err) {
        expect(err).toBeInstanceOf(CliError);
        expect((err as CliError).apiError).toEqual({
          code: 'bad_request',
          message: '--ttl must be a positive integer number of minutes',
        });
        expect((err as CliError).exitCode).toBe(2);
      }
    },
  );
});
