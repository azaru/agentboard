import { describe, expect, it } from 'vitest';
import { decideRepair } from './application/repairPolicy.js';

describe('decideRepair', () => {
  it('returns none when verifyGateFailed is false', () => {
    expect(decideRepair({
      verifyGateFailed: false,
      repair: { enabled: true },
      currentAttempt: 0,
    })).toEqual({ action: 'none' });
  });

  it('returns none when repair.enabled is false', () => {
    expect(decideRepair({
      verifyGateFailed: true,
      repair: { enabled: false },
      currentAttempt: 0,
    })).toEqual({ action: 'none' });
  });

  it('returns none when repair is undefined', () => {
    expect(decideRepair({
      verifyGateFailed: true,
      currentAttempt: 0,
    })).toEqual({ action: 'none' });
  });

  it('creates nextAttempt 1 when currentAttempt is 0 and repair is enabled', () => {
    expect(decideRepair({
      verifyGateFailed: true,
      repair: { enabled: true },
      currentAttempt: 0,
    })).toEqual({ action: 'create', nextAttempt: 1, maxAttempts: 3 });
  });

  it('creates nextAttempt 2 when currentAttempt is 1', () => {
    expect(decideRepair({
      verifyGateFailed: true,
      repair: { enabled: true },
      currentAttempt: 1,
    })).toEqual({ action: 'create', nextAttempt: 2, maxAttempts: 3 });
  });

  it('exhausts when currentAttempt is greater than explicit maxAttempts', () => {
    expect(decideRepair({
      verifyGateFailed: true,
      repair: { enabled: true, maxAttempts: 2 },
      currentAttempt: 3,
    })).toEqual({ action: 'exhausted', attempts: 3, maxAttempts: 2 });
  });

  it('exhausts when currentAttempt equals explicit maxAttempts', () => {
    expect(decideRepair({
      verifyGateFailed: true,
      repair: { enabled: true, maxAttempts: 2 },
      currentAttempt: 2,
    })).toEqual({ action: 'exhausted', attempts: 2, maxAttempts: 2 });
  });

  it('defaults maxAttempts to 3', () => {
    expect(decideRepair({
      verifyGateFailed: true,
      repair: { enabled: true },
      currentAttempt: 3,
    })).toEqual({ action: 'exhausted', attempts: 3, maxAttempts: 3 });
  });
});
