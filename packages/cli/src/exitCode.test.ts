import { describe, it, expect } from 'vitest';
import { exitCodeFromApiCode, ERROR_CODE_MAP } from './exitCode.js';

describe('exitCodeFromApiCode', () => {
  it('maps not_found to 3', () => {
    expect(exitCodeFromApiCode('not_found')).toBe(3);
  });

  it('maps conflict to 4', () => {
    expect(exitCodeFromApiCode('conflict')).toBe(4);
  });

  it('maps invalid_transition to 5', () => {
    expect(exitCodeFromApiCode('invalid_transition')).toBe(5);
  });

  it('maps validation_failed to 6', () => {
    expect(exitCodeFromApiCode('validation_failed')).toBe(6);
  });

  it('maps bad_request to 2', () => {
    expect(exitCodeFromApiCode('bad_request')).toBe(2);
  });

  it('maps unauthorized to 8', () => {
    expect(exitCodeFromApiCode('unauthorized')).toBe(8);
  });

  it('maps forbidden to 9', () => {
    expect(exitCodeFromApiCode('forbidden')).toBe(9);
  });

  it('maps lease_lost to 10', () => {
    expect(exitCodeFromApiCode('lease_lost')).toBe(10);
  });

  it('maps claim_taken to 4', () => {
    expect(exitCodeFromApiCode('claim_taken')).toBe(4);
  });

  it('returns 1 for unknown codes', () => {
    expect(exitCodeFromApiCode('something_weird')).toBe(1);
  });

  it('returns 1 when code is undefined', () => {
    expect(exitCodeFromApiCode(undefined)).toBe(1);
  });

  it('covers all entries in ERROR_CODE_MAP', () => {
    for (const [code, expected] of Object.entries(ERROR_CODE_MAP)) {
      expect(exitCodeFromApiCode(code)).toBe(expected);
    }
  });
});
