import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

import type { RunVerificationResult, VerificationAttestation } from '@agentboard/contracts';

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

function payloadHash(verification: RunVerificationResult): string {
  return createHash('sha256')
    .update(stableStringify(unsignedVerification(verification)))
    .digest('hex');
}

function loadAttestationKeys(): Record<string, string> {
  const raw = process.env['AGENTBOARD_VERIFY_ATTESTATION_KEYS'];
  if (!raw?.trim()) return {};
  const parsed = JSON.parse(raw) as unknown;
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('AGENTBOARD_VERIFY_ATTESTATION_KEYS must be a JSON object');
  }
  const keys: Record<string, string> = {};
  for (const [keyId, secret] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof secret === 'string' && secret.length > 0) keys[keyId] = secret;
  }
  return keys;
}

function safeEqualHex(a: string, b: string): boolean {
  const left = Buffer.from(a, 'hex');
  const right = Buffer.from(b, 'hex');
  return left.length === right.length && timingSafeEqual(left, right);
}

export function verifyRunVerificationTrust(verification: RunVerificationResult): RunVerificationResult {
  const attestation = verification.attestation;
  if (!attestation) {
    return { ...verification, trust: 'self_reported' };
  }
  if (attestation.type !== 'hmac_sha256') {
    throw new Error(`Unsupported verification attestation type '${attestation.type}'`);
  }
  const keys = loadAttestationKeys();
  const secret = keys[attestation.keyId];
  if (!secret) {
    throw new Error(`Unknown verification attestation key '${attestation.keyId}'`);
  }
  const expectedPayloadHash = payloadHash(verification);
  if (!safeEqualHex(expectedPayloadHash, attestation.payloadHash)) {
    throw new Error('Verification attestation payload hash mismatch');
  }
  const expectedSignature = createHmac('sha256', secret)
    .update(attestation.payloadHash)
    .digest('hex');
  if (!safeEqualHex(expectedSignature, attestation.signature)) {
    throw new Error('Verification attestation signature mismatch');
  }
  const verifiedAttestation: VerificationAttestation = {
    ...attestation,
    verified: true,
  };
  return {
    ...verification,
    trust: 'attested',
    attestation: verifiedAttestation,
  };
}
