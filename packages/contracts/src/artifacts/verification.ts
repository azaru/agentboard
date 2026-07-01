import { z } from 'zod';

export const VerificationCheckStatusSchema = z.enum(['passed', 'failed', 'skipped']);
export const VerificationCheckTypeSchema = z.enum(['command', 'test', 'manual']);
export const VerificationTrustLevelSchema = z.enum(['self_reported', 'attested']);

export const VerificationAttestationSchema = z.object({
  type: z.literal('hmac_sha256'),
  keyId: z.string(),
  payloadHash: z.string(),
  signature: z.string(),
  verified: z.boolean().optional(),
}).strict();

export const VerificationCheckSchema = z.object({
  id: z.string().optional(),
  name: z.string(),
  passed: z.boolean(),
  status: VerificationCheckStatusSchema.optional(),
  type: VerificationCheckTypeSchema.optional(),
  repo: z.string().optional(),
  cwd: z.string().optional(),
  command: z.string().optional(),
  scope: z.string().optional(),
  details: z.string().optional(),
}).strict();

export const RunVerificationResultSchema = z.object({
  passed: z.boolean(),
  trust: VerificationTrustLevelSchema.optional(),
  attestation: VerificationAttestationSchema.optional(),
  command: z.string().optional(),
  exitCode: z.number().int().optional(),
  timedOut: z.boolean().optional(),
  stdoutTail: z.string().optional(),
  stderrTail: z.string().optional(),
  durationMs: z.number().int().nonnegative().optional(),
  checks: z.array(VerificationCheckSchema).optional(),
}).strict();

export type VerificationCheckStatus = z.infer<typeof VerificationCheckStatusSchema>;
export type VerificationCheckType = z.infer<typeof VerificationCheckTypeSchema>;
export type VerificationTrustLevel = z.infer<typeof VerificationTrustLevelSchema>;
export type VerificationAttestation = z.infer<typeof VerificationAttestationSchema>;
export type VerificationCheck = z.infer<typeof VerificationCheckSchema>;
export type RunVerificationResult = z.infer<typeof RunVerificationResultSchema>;

export function parseRunVerificationResult(input: unknown): RunVerificationResult {
  return RunVerificationResultSchema.parse(input);
}
