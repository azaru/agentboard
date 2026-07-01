import { createHash, createHmac } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import type { RunVerificationResult } from '@agentboard/contracts';
import { verifyRunVerificationTrust } from './verificationAttestation.js';

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map(key =>
    `${JSON.stringify(key)}:${stableStringify(record[key])}`
  ).join(',')}}`;
}

function signVerificationResult(
  verification: RunVerificationResult,
  input: { keyId: string; secret: string },
): RunVerificationResult {
  const payloadHash = createHash('sha256').update(stableStringify(verification)).digest('hex');
  const signature = createHmac('sha256', input.secret).update(payloadHash).digest('hex');
  return {
    ...verification,
    attestation: {
      type: 'hmac_sha256',
      keyId: input.keyId,
      payloadHash,
      signature,
    },
  };
}

describe('verifyRunVerificationTrust', () => {
  afterEach(() => {
    delete process.env.AGENTBOARD_VERIFY_ATTESTATION_KEYS;
  });

  it('marks unsigned verification as self_reported', () => {
    const verification = verifyRunVerificationTrust({ passed: true, command: 'pnpm test' });

    expect(verification.trust).toBe('self_reported');
  });

  it('marks valid HMAC attestation as attested', () => {
    process.env.AGENTBOARD_VERIFY_ATTESTATION_KEYS = JSON.stringify({ key1: 'secret' });
    const signed = signVerificationResult(
      { passed: true, command: 'pnpm test', exitCode: 0, timedOut: false },
      { keyId: 'key1', secret: 'secret' },
    );

    const verification = verifyRunVerificationTrust(signed);

    expect(verification.trust).toBe('attested');
    expect(verification.attestation?.verified).toBe(true);
  });

  it('rejects a tampered attestation', () => {
    process.env.AGENTBOARD_VERIFY_ATTESTATION_KEYS = JSON.stringify({ key1: 'secret' });
    const signed = signVerificationResult(
      { passed: true, command: 'pnpm test', exitCode: 0, timedOut: false },
      { keyId: 'key1', secret: 'secret' },
    );

    expect(() => verifyRunVerificationTrust({ ...signed, exitCode: 1 })).toThrow(/payload hash mismatch/);
  });
});
