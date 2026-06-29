import { createHash, createHmac } from 'node:crypto';

import type { RunVerificationResult, VerificationAttestation } from '@agentboard/api-client';

export interface VerificationAttestationConfig {
  keyId: string;
  secret: string;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map(key =>
    `${JSON.stringify(key)}:${stableStringify(record[key])}`
  ).join(',')}}`;
}

function unsignedVerification(verification: RunVerificationResult): Record<string, unknown> {
  const { attestation: _attestation, trust: _trust, ...rest } = verification;
  return rest;
}

export function verificationPayloadHash(verification: RunVerificationResult): string {
  return createHash('sha256')
    .update(stableStringify(unsignedVerification(verification)))
    .digest('hex');
}

export function signVerificationResult(
  verification: RunVerificationResult,
  config: VerificationAttestationConfig | undefined,
): RunVerificationResult {
  if (!config) return verification;
  const payloadHash = verificationPayloadHash(verification);
  const signature = createHmac('sha256', config.secret)
    .update(payloadHash)
    .digest('hex');
  const attestation: VerificationAttestation = {
    type: 'hmac_sha256',
    keyId: config.keyId,
    payloadHash,
    signature,
  };
  return {
    ...verification,
    attestation,
  };
}
