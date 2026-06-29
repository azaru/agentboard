import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { RunVerificationResult, VerificationCheck } from '@agentboard/api-client';

import type { CommandResult } from './executor.js';
import { runCommand } from './executor.js';
export { signVerificationResult, verificationPayloadHash } from './attestation.js';

export interface RunVerificationInput {
  verifyCommand?: string;
  verifyTimeoutMs: number;
  graceMs: number;
  maxOutputBytes: number;
  cwd: string;
  env: Record<string, string>;
  contextDir: string;
  signal?: AbortSignal;
}

interface AcceptanceCriterion {
  id?: string;
  description: string;
  check: {
    type: string;
    command?: string;
    name?: string;
    instructions?: string;
  };
}

export function buildVerificationResult(
  command: string,
  result: CommandResult,
  durationMs: number,
): RunVerificationResult & {
  command: string;
  exitCode: number;
  timedOut: boolean;
  stdoutTail: string;
  stderrTail: string;
  durationMs: number;
} {
  return {
    passed: result.exitCode === 0 && !result.timedOut && !result.cancelled,
    command,
    exitCode: result.exitCode,
    timedOut: result.timedOut,
    stdoutTail: result.stdoutTail,
    stderrTail: result.stderrTail,
    durationMs,
  };
}

export function readAcceptanceCriteria(contextDir: string): AcceptanceCriterion[] {
  try {
    const raw = readFileSync(join(contextDir, 'acceptance.json'), 'utf8');
    const parsed = JSON.parse(raw) as { criteria?: unknown };
    return Array.isArray(parsed.criteria) ? parsed.criteria as AcceptanceCriterion[] : [];
  } catch {
    return [];
  }
}

export function composeVerification(opts: {
  command?: string;
  baseResult?: {
    passed: boolean;
    exitCode?: number;
    timedOut?: boolean;
    stdoutTail?: string;
    stderrTail?: string;
    durationMs: number;
  };
  checks: VerificationCheck[];
}): RunVerificationResult {
  const passed = (opts.baseResult?.passed ?? true) && opts.checks.every(check => check.passed);
  return {
    passed,
    ...(opts.command ? { command: opts.command } : {}),
    ...(opts.baseResult ? {
      exitCode: opts.baseResult.exitCode,
      timedOut: opts.baseResult.timedOut,
      stdoutTail: opts.baseResult.stdoutTail,
      stderrTail: opts.baseResult.stderrTail,
      durationMs: opts.baseResult.durationMs,
    } : {}),
    ...(opts.checks.length > 0 ? { checks: opts.checks } : {}),
  };
}

export async function runVerification(
  input: RunVerificationInput,
): Promise<RunVerificationResult | undefined> {
  const criteria = readAcceptanceCriteria(input.contextDir);
  if (!input.verifyCommand && !criteria.some(criterion => criterion.check.type === 'command')) {
    return undefined;
  }

  let baseVerificationResult: Parameters<typeof composeVerification>[0]['baseResult'];
  if (input.verifyCommand) {
    const startedAt = process.hrtime.bigint();
    const result = await runCommand({
      command: input.verifyCommand,
      cwd: input.cwd,
      env: input.env,
      timeoutMs: input.verifyTimeoutMs,
      graceMs: input.graceMs,
      maxOutputBytes: input.maxOutputBytes,
      signal: input.signal,
    });
    const durationMs = Number((process.hrtime.bigint() - startedAt) / 1_000_000n);
    baseVerificationResult = buildVerificationResult(input.verifyCommand, result, durationMs);
  }

  const checks: VerificationCheck[] = [];
  for (const criterion of criteria) {
    if (criterion.check.type === 'command') {
      const criterionResult = await runCommand({
        command: criterion.check.command ?? '',
        cwd: input.cwd,
        env: input.env,
        timeoutMs: input.verifyTimeoutMs,
        graceMs: input.graceMs,
        maxOutputBytes: input.maxOutputBytes,
        signal: input.signal,
      });
      const passed = criterionResult.exitCode === 0 && !criterionResult.timedOut && !criterionResult.cancelled;
      checks.push({
        id: criterion.id,
        name: criterion.description,
        passed,
        status: passed ? 'passed' : 'failed',
        type: 'command',
        details: passed
          ? undefined
          : criterionResult.stderrTail || criterionResult.stdoutTail || `exit ${criterionResult.exitCode}`,
      });
    } else if (criterion.check.type === 'test') {
      checks.push({
        id: criterion.id,
        name: criterion.description,
        passed: true,
        status: 'skipped',
        type: 'test',
        details: 'test selector — not auto-run by runner',
      });
    } else if (criterion.check.type === 'manual') {
      checks.push({
        id: criterion.id,
        name: criterion.description,
        passed: true,
        status: 'skipped',
        type: 'manual',
        details: criterion.check.instructions ?? 'manual verification required',
      });
    }
  }

  return composeVerification({
    command: input.verifyCommand,
    baseResult: baseVerificationResult,
    checks,
  });
}
