import { describe, expect, it } from 'vitest';
import {
  RunVerificationResultSchema,
  parseRunVerificationResult,
} from './verification.js';

describe('RunVerificationResultSchema', () => {
  it('parses an attested verification result with checks', () => {
    const verification = parseRunVerificationResult({
      passed: true,
      trust: 'attested',
      command: 'pnpm test',
      durationMs: 1200,
      checks: [
        {
          id: 'api-tests',
          name: 'API tests',
          passed: true,
          status: 'passed',
          type: 'command',
          repo: 'api',
          cwd: 'packages/api',
          command: 'pnpm test',
          scope: 'service',
        },
      ],
      attestation: {
        type: 'hmac_sha256',
        keyId: 'runner-key',
        payloadHash: 'abc123',
        signature: 'def456',
        verified: true,
      },
    });

    expect(verification.attestation?.verified).toBe(true);
    expect(verification.checks?.[0]).toMatchObject({
      type: 'command',
      status: 'passed',
      repo: 'api',
    });
  });

  it('rejects malformed attestation payloads', () => {
    const parsed = RunVerificationResultSchema.safeParse({
      passed: false,
      attestation: {
        type: 'hmac_sha256',
        keyId: 'runner-key',
        payloadHash: 'abc123',
      },
    });

    expect(parsed.success).toBe(false);
    if (parsed.success) {
      return;
    }
    expect(parsed.error.issues[0]?.path).toEqual(['attestation', 'signature']);
  });
});
