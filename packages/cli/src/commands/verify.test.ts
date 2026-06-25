import { Command } from 'commander';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ERROR_CODE_MAP, VERIFICATION_FAILED_EXIT_CODE } from '../exitCode.js';
import type { Config } from '../client.js';

const mocks = vi.hoisted(() => ({
  loadConfig: vi.fn(),
  runVerification: vi.fn(),
}));

vi.mock('@agentboard/runner/config', () => ({ loadConfig: mocks.loadConfig }));
vi.mock('@agentboard/runner/verify', () => ({ runVerification: mocks.runVerification }));

describe('verify command', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    mocks.loadConfig.mockReset();
    mocks.runVerification.mockReset();
    process.exitCode = undefined;
  });

  it('prints JSON summary and exits non-zero when verification fails', async () => {
    mocks.loadConfig.mockReturnValue(runnerConfig());
    mocks.runVerification.mockResolvedValue({
      passed: false,
      command: 'pnpm test',
      exitCode: 1,
      timedOut: false,
      stdoutTail: '',
      stderrTail: 'fail',
    });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse(200, { ok: true }));
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const { registerVerify } = await import('./verify.js');

    const program = commandProgram();
    registerVerify(program, () => cliConfig());
    await program.parseAsync(['node', 'agentboard', 'verify', 'T-1', '--workflow', 'implement', '--json']);

    expect(process.exitCode).toBe(VERIFICATION_FAILED_EXIT_CODE);
    expect(JSON.parse(String(stdout.mock.calls[0]?.[0]))).toEqual({
      schemaVersion: 1,
      command: 'verify',
      taskKey: 'T-1',
      workflow: 'implement',
      verification: {
        passed: false,
        command: 'pnpm test',
        exitCode: 1,
        timedOut: false,
        stdoutTail: '',
        stderrTail: 'fail',
      },
    });
  });

  it('prints actionable JSON and exits non-zero when no verification is configured', async () => {
    mocks.loadConfig.mockReturnValue(runnerConfig());
    mocks.runVerification.mockResolvedValue(undefined);
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const { registerVerify } = await import('./verify.js');

    const program = commandProgram();
    registerVerify(program, () => cliConfig());
    await program.parseAsync(['node', 'agentboard', 'verify', 'T-1', '--workflow', 'implement', '--json']);

    expect(process.exitCode).toBe(ERROR_CODE_MAP['bad_request']);
    expect(fetchMock).not.toHaveBeenCalled();
    const output = JSON.parse(String(stdout.mock.calls[0]?.[0]));
    expect(output.schemaVersion).toBe(1);
    expect(output.command).toBe('verify');
    expect(output.taskKey).toBe('T-1');
    expect(output.verification).toBeNull();
    expect(output.message).toContain('Add verifyCommand');
  });
});

function commandProgram(): Command {
  return new Command()
    .exitOverride()
    .allowExcessArguments(false);
}

function cliConfig(): Config {
  return {
    url: 'http://agentboard.test',
    token: 'test-token',
    worker: 'worker-1',
    project: 'project-1',
    json: false,
  };
}

function runnerConfig() {
  return {
    url: 'http://agentboard.test',
    token: 'test-token',
    worker: 'runner-1',
    repo: '/repo',
    worktrees: '/tmp/wt',
    poll_interval_seconds: 5,
    max_parallel: 1,
    timeoutSeconds: 3600,
    graceSeconds: 10,
    maxOutputBytes: 5_000_000,
    workflows: {
      implement: {
        command: 'echo hi',
        verifyCommand: 'pnpm test',
      },
    },
    git: {
      remote: 'origin',
      branchTemplate: 'agentboard/{taskKey}-{runId}',
      commitMessageTemplate: '{taskKey}: {taskTitle}',
      pushOnSuccess: true,
    },
  };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
