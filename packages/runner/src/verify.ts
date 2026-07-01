import { readFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

import {
  parseAcceptance,
  type AcceptanceCriterion,
  type RunVerificationResult,
  type VerificationCheck,
} from '@agentboard/contracts';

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
  selectedRepoKey: string;
  signal?: AbortSignal;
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
    return parseAcceptance(raw).criteria as AcceptanceCriterion[];
  } catch {
    return [];
  }
}

function criterionRepo(criterion: AcceptanceCriterion, selectedRepoKey: string): string {
  return ('repo' in criterion ? criterion.repo : undefined) ?? selectedRepoKey;
}

function criterionCwd(criterion: AcceptanceCriterion): string | undefined {
  return 'cwd' in criterion ? criterion.cwd : undefined;
}

function criterionScope(criterion: AcceptanceCriterion): string | undefined {
  return 'scope' in criterion ? criterion.scope : undefined;
}

function criterionCommand(criterion: AcceptanceCriterion): string | undefined {
  return criterion.check.type === 'command' ? criterion.check.command : undefined;
}

function resolveCriterionCwd(baseCwd: string, criterionCwd: string | undefined): string {
  if (!criterionCwd) return baseCwd;
  if (isAbsolute(criterionCwd)) {
    throw new Error(`cwd '${criterionCwd}' must be relative to the repo`);
  }
  const resolved = resolve(baseCwd, criterionCwd);
  const rel = relative(baseCwd, resolved);
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error(`cwd '${criterionCwd}' escapes the repo`);
  }
  return resolved;
}

function checkContext(criterion: AcceptanceCriterion, input: RunVerificationInput): Pick<VerificationCheck, 'repo' | 'cwd' | 'command' | 'scope'> {
  return {
    repo: criterionRepo(criterion, input.selectedRepoKey),
    cwd: criterionCwd(criterion) ?? '.',
    ...(criterionCommand(criterion) ? { command: criterionCommand(criterion) } : {}),
    ...(criterionScope(criterion) ? { scope: criterionScope(criterion) } : {}),
  };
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
    const repo = criterionRepo(criterion, input.selectedRepoKey);
    const context = checkContext(criterion, input);
    if (repo !== input.selectedRepoKey) {
      checks.push({
        id: criterion.id,
        name: criterion.description,
        passed: false,
        status: 'failed',
        type: criterion.check.type as VerificationCheck['type'],
        ...context,
        details: `Repo '${repo}' is not selected for this run`,
      });
      continue;
    }

    if (criterion.check.type === 'command') {
      let resolvedCriterionCwd: string;
      try {
        resolvedCriterionCwd = resolveCriterionCwd(input.cwd, criterionCwd(criterion));
      } catch (error: unknown) {
        checks.push({
          id: criterion.id,
          name: criterion.description,
          passed: false,
          status: 'failed',
          type: 'command',
          ...context,
          details: error instanceof Error ? error.message : String(error),
        });
        continue;
      }
      const criterionResult = await runCommand({
        command: criterion.check.command ?? '',
        cwd: resolvedCriterionCwd,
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
        ...context,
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
        ...context,
        details: 'test selector — not auto-run by runner',
      });
    } else if (criterion.check.type === 'manual') {
      checks.push({
        id: criterion.id,
        name: criterion.description,
        passed: true,
        status: 'skipped',
        type: 'manual',
        ...context,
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
