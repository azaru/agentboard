import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ERROR_CODE_MAP, VERIFICATION_FAILED_EXIT_CODE } from '../exitCode.js';
import type { Config } from '../client.js';

const mocks = vi.hoisted(() => ({
  execFile: vi.fn(),
  readFileSync: vi.fn(),
  loadConfig: vi.fn(),
  runVerification: vi.fn(),
  signVerificationResult: vi.fn((verification) => verification),
}));

vi.mock('node:child_process', () => ({ execFile: mocks.execFile }));
vi.mock('node:fs', () => ({ readFileSync: mocks.readFileSync }));
vi.mock('@agentboard/runner/config', () => ({ loadConfig: mocks.loadConfig }));
vi.mock('@agentboard/runner/verify', () => ({
  runVerification: mocks.runVerification,
  signVerificationResult: mocks.signVerificationResult,
}));

describe('verify command', () => {
  beforeEach(() => {
    mockCurrentBranch('agentboard/T-1-1234abcd');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    mocks.execFile.mockReset();
    mocks.readFileSync.mockReset();
    mocks.readFileSync.mockImplementation(() => {
      throw new Error('ENOENT');
    });
    mocks.loadConfig.mockReset();
    mocks.runVerification.mockReset();
    mocks.signVerificationResult.mockReset();
    mocks.signVerificationResult.mockImplementation((verification) => verification);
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
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse(200, { ok: true }));
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const { registerVerify } = await import('./verify.js');

    const program = commandProgram();
    registerVerify(program, () => cliConfig());
    await program.parseAsync(['node', 'agentboard', 'verify', 'T-1', '--workflow', 'implement', '--json']);

    expect(process.exitCode).toBe(VERIFICATION_FAILED_EXIT_CODE);
    expect(mocks.runVerification).toHaveBeenCalledWith(expect.objectContaining({
      selectedRepoKey: 'default',
      repos: [{ key: 'default' }],
    }));
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1]?.body))).toMatchObject({
      branch: 'agentboard/T-1-1234abcd',
    });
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

  it('passes the selected repo from run metadata to attended verification', async () => {
    mocks.loadConfig.mockReturnValue({
      ...runnerConfig(),
      repos: [
        { key: 'api', path: '/repo/api', worktrees: '/tmp/wt/api', workflows: [], git: runnerConfig().git },
        { key: 'web', path: '/repo/web', worktrees: '/tmp/wt/web', workflows: [], git: runnerConfig().git },
      ],
    });
    mocks.readFileSync.mockReturnValue(JSON.stringify({ selected_repo: { key: 'web' } }));
    mocks.runVerification.mockResolvedValue({
      passed: true,
      command: 'pnpm test',
      exitCode: 0,
      timedOut: false,
    });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse(200, { ok: true }));
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const { registerVerify } = await import('./verify.js');

    const program = commandProgram();
    registerVerify(program, () => cliConfig());
    await program.parseAsync(['node', 'agentboard', 'verify', 'T-1', '--workflow', 'implement']);

    expect(mocks.runVerification).toHaveBeenCalledWith(expect.objectContaining({
      selectedRepoKey: 'web',
      repos: [{ key: 'api' }, { key: 'web' }],
    }));
  });

  it('fails before reporting when current branch is not an AgentBoard run branch', async () => {
    mocks.loadConfig.mockReturnValue(runnerConfig());
    mocks.runVerification.mockResolvedValue({
      passed: true,
      command: 'pnpm test',
      exitCode: 0,
      timedOut: false,
    });
    mockCurrentBranch('feature/manual-fix');
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const { registerVerify } = await import('./verify.js');

    const program = commandProgram();
    registerVerify(program, () => cliConfig());
    await program.parseAsync(['node', 'agentboard', 'verify', 'T-1', '--workflow', 'implement', '--json']);

    expect(process.exitCode).toBe(ERROR_CODE_MAP['bad_request']);
    expect(mocks.runVerification).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    const output = JSON.parse(String(stdout.mock.calls[0]?.[0]));
    expect(output.error.code).toBe('bad_request');
    expect(output.error.message).toContain("Current branch 'feature/manual-fix'");
    expect(output.error.message).toContain('agentboard/T-1-<8-hex-run-prefix>');
  });

  it('fails before reporting when current git branch cannot be read', async () => {
    mocks.loadConfig.mockReturnValue(runnerConfig());
    mocks.runVerification.mockResolvedValue({
      passed: true,
      command: 'pnpm test',
      exitCode: 0,
      timedOut: false,
    });
    mockCurrentBranch(undefined);
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const { registerVerify } = await import('./verify.js');

    const program = commandProgram();
    registerVerify(program, () => cliConfig());
    await program.parseAsync(['node', 'agentboard', 'verify', 'T-1', '--workflow', 'implement', '--json']);

    expect(process.exitCode).toBe(ERROR_CODE_MAP['bad_request']);
    expect(mocks.runVerification).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    const output = JSON.parse(String(stdout.mock.calls[0]?.[0]));
    expect(output.error.code).toBe('bad_request');
    expect(output.error.message).toContain("AgentBoard git branch for task 'T-1'");
    expect(output.error.message).toContain('agentboard/T-1-<8-hex-run-prefix>');
  });

  it('fails before reporting when current AgentBoard branch belongs to a different task', async () => {
    mocks.loadConfig.mockReturnValue(runnerConfig());
    mocks.runVerification.mockResolvedValue({
      passed: true,
      command: 'pnpm test',
      exitCode: 0,
      timedOut: false,
    });
    mockCurrentBranch('agentboard/T-2-1234abcd');
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const { registerVerify } = await import('./verify.js');

    const program = commandProgram();
    registerVerify(program, () => cliConfig());
    await program.parseAsync(['node', 'agentboard', 'verify', 'T-1', '--workflow', 'implement', '--json']);

    expect(process.exitCode).toBe(ERROR_CODE_MAP['bad_request']);
    expect(fetchMock).not.toHaveBeenCalled();
    const output = JSON.parse(String(stdout.mock.calls[0]?.[0]));
    expect(output.error.code).toBe('bad_request');
    expect(output.error.message).toContain("belongs to task 'T-2'");
    expect(output.error.message).toContain("verify was run for task 'T-1'");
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

type ExecFileMockCallback = (
  error: Error | null,
  result?: { stdout: string; stderr: string },
) => void;

function mockCurrentBranch(branch: string | undefined): void {
  mocks.execFile.mockImplementation((
    _cmd: string,
    _args: string[],
    _opts: Record<string, unknown>,
    callback: ExecFileMockCallback,
  ) => {
    if (branch === undefined) {
      callback(new Error('not a git repository'));
      return;
    }
    callback(null, { stdout: `${branch}\n`, stderr: '' });
  });
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
