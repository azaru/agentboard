import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp } from 'node:fs/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';

describe('runVerification()', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('returns undefined without verify command or acceptance command criteria', async () => {
    const { runVerification } = await import('./verify.js');
    const dir = await mkdtemp(join(tmpdir(), 'agentboard-verify-'));
    const contextDir = join(dir, '.agentboard', 'context');
    mkdirSync(contextDir, { recursive: true });
    writeFileSync(join(contextDir, 'acceptance.json'), JSON.stringify({
      schemaVersion: 1,
      criteria: [{
        id: 'manual-1',
        description: 'review copy',
        check: { type: 'manual', instructions: 'read it' },
      }],
    }));

    await expect(runVerification({
      verifyCommand: undefined,
      verifyTimeoutMs: 1000,
      graceMs: 100,
      maxOutputBytes: 1000,
      cwd: dir,
      env: {},
      contextDir,
      selectedRepoKey: 'default',
    })).resolves.toBeUndefined();
  });

  it('runs verify command and composes a passed result', async () => {
    const runCommand = vi.fn().mockResolvedValue({
      exitCode: 0,
      stdoutTail: 'ok',
      stderrTail: '',
      timedOut: false,
      cancelled: false,
      truncated: false,
    });
    vi.doMock('./executor.js', () => ({ runCommand }));
    const { runVerification } = await import('./verify.js');
    const dir = await mkdtemp(join(tmpdir(), 'agentboard-verify-'));

    const verification = await runVerification({
      verifyCommand: 'pnpm test',
      verifyTimeoutMs: 1000,
      graceMs: 100,
      maxOutputBytes: 1000,
      cwd: dir,
      env: { NODE_ENV: 'test' },
      contextDir: join(dir, '.agentboard', 'context'),
      selectedRepoKey: 'default',
    });

    expect(runCommand).toHaveBeenCalledWith(expect.objectContaining({
      command: 'pnpm test',
      cwd: dir,
      timeoutMs: 1000,
      graceMs: 100,
      maxOutputBytes: 1000,
      env: { NODE_ENV: 'test' },
    }));
    expect(verification).toEqual(expect.objectContaining({
      passed: true,
      command: 'pnpm test',
      exitCode: 0,
      timedOut: false,
      stdoutTail: 'ok',
      stderrTail: '',
      durationMs: expect.any(Number),
    }));
  });

  it('runs command criteria and reports failed checks', async () => {
    const runCommand = vi.fn().mockResolvedValue({
      exitCode: 1,
      stdoutTail: '',
      stderrTail: 'criterion failed',
      timedOut: false,
      cancelled: false,
      truncated: false,
    });
    vi.doMock('./executor.js', () => ({ runCommand }));
    const { runVerification } = await import('./verify.js');
    const dir = await mkdtemp(join(tmpdir(), 'agentboard-verify-'));
    const contextDir = join(dir, '.agentboard', 'context');
    mkdirSync(contextDir, { recursive: true });
    writeFileSync(join(contextDir, 'acceptance.json'), JSON.stringify({
      schemaVersion: 1,
      criteria: [{
        id: 'criterion-1',
        description: 'rejects invalid payloads',
        check: { type: 'command', command: 'pnpm test invalid' },
      }],
    }));

    const verification = await runVerification({
      verifyTimeoutMs: 1000,
      graceMs: 100,
      maxOutputBytes: 1000,
      cwd: dir,
      env: {},
      contextDir,
      selectedRepoKey: 'default',
    });

    expect(verification).toEqual({
      passed: false,
      checks: [{
        id: 'criterion-1',
        name: 'rejects invalid payloads',
        passed: false,
        status: 'failed',
        type: 'command',
        repo: 'default',
        cwd: '.',
        command: 'pnpm test invalid',
        details: 'criterion failed',
      }],
    });
  });

  it('runs repo-scoped command criteria in a validated relative cwd', async () => {
    const runCommand = vi.fn().mockResolvedValue({
      exitCode: 0,
      stdoutTail: 'criterion ok',
      stderrTail: '',
      timedOut: false,
      cancelled: false,
      truncated: false,
    });
    vi.doMock('./executor.js', () => ({ runCommand }));
    const { runVerification } = await import('./verify.js');
    const dir = await mkdtemp(join(tmpdir(), 'agentboard-verify-'));
    const contextDir = join(dir, '.agentboard', 'context');
    mkdirSync(contextDir, { recursive: true });
    writeFileSync(join(contextDir, 'acceptance.json'), JSON.stringify({
      schemaVersion: 2,
      criteria: [{
        id: 'api-tests',
        description: 'API tests pass',
        repo: 'api',
        cwd: 'packages/api',
        scope: 'service',
        check: { type: 'command', command: 'pnpm test' },
      }],
    }));

    const verification = await runVerification({
      verifyTimeoutMs: 1000,
      graceMs: 100,
      maxOutputBytes: 1000,
      cwd: dir,
      env: {},
      contextDir,
      selectedRepoKey: 'api',
    });

    expect(runCommand).toHaveBeenCalledWith(expect.objectContaining({
      command: 'pnpm test',
      cwd: join(dir, 'packages/api'),
    }));
    expect(verification?.checks?.[0]).toMatchObject({
      id: 'api-tests',
      passed: true,
      repo: 'api',
      cwd: 'packages/api',
      command: 'pnpm test',
      scope: 'service',
    });
  });

  it('fails criteria for unknown repos or cwd traversal without running commands', async () => {
    const runCommand = vi.fn();
    vi.doMock('./executor.js', () => ({ runCommand }));
    const { runVerification } = await import('./verify.js');
    const dir = await mkdtemp(join(tmpdir(), 'agentboard-verify-'));
    const contextDir = join(dir, '.agentboard', 'context');
    mkdirSync(contextDir, { recursive: true });
    writeFileSync(join(contextDir, 'acceptance.json'), JSON.stringify({
      schemaVersion: 2,
      criteria: [
        {
          id: 'web-tests',
          description: 'Web tests pass',
          repo: 'web',
          check: { type: 'command', command: 'pnpm test' },
        },
        {
          id: 'escape',
          description: 'Cannot escape repo',
          repo: 'api',
          cwd: '../outside',
          check: { type: 'command', command: 'pnpm test' },
        },
      ],
    }));

    const verification = await runVerification({
      verifyTimeoutMs: 1000,
      graceMs: 100,
      maxOutputBytes: 1000,
      cwd: dir,
      env: {},
      contextDir,
      selectedRepoKey: 'api',
    });

    expect(runCommand).not.toHaveBeenCalled();
    expect(verification?.passed).toBe(false);
    expect(verification?.checks).toEqual([
      expect.objectContaining({
        id: 'web-tests',
        repo: 'web',
        passed: false,
        details: "Repo 'web' is not selected for this run",
      }),
      expect.objectContaining({
        id: 'escape',
        repo: 'api',
        cwd: '../outside',
        passed: false,
        details: "cwd '../outside' escapes the repo",
      }),
    ]);
  });

  it('reports non-selected repo checks as failed while running selected repo checks', async () => {
    const runCommand = vi.fn().mockResolvedValue({
      exitCode: 0,
      stdoutTail: 'api ok',
      stderrTail: '',
      timedOut: false,
      cancelled: false,
      truncated: false,
    });
    vi.doMock('./executor.js', () => ({ runCommand }));
    const { runVerification } = await import('./verify.js');
    const dir = await mkdtemp(join(tmpdir(), 'agentboard-verify-'));
    const contextDir = join(dir, '.agentboard', 'context');
    mkdirSync(contextDir, { recursive: true });
    writeFileSync(join(contextDir, 'acceptance.json'), JSON.stringify({
      schemaVersion: 2,
      criteria: [
        {
          id: 'api-tests',
          description: 'API tests pass',
          repo: 'api',
          check: { type: 'command', command: 'pnpm test:api' },
        },
        {
          id: 'web-tests',
          description: 'Web tests pass',
          repo: 'web',
          check: { type: 'command', command: 'pnpm test:web' },
        },
      ],
    }));

    const verification = await runVerification({
      verifyTimeoutMs: 1000,
      graceMs: 100,
      maxOutputBytes: 1000,
      cwd: dir,
      env: {},
      contextDir,
      selectedRepoKey: 'api',
    });

    expect(runCommand).toHaveBeenCalledOnce();
    expect(verification?.passed).toBe(false);
    expect(verification?.checks).toEqual([
      expect.objectContaining({
        id: 'api-tests',
        repo: 'api',
        cwd: '.',
        passed: true,
      }),
      expect.objectContaining({
        id: 'web-tests',
        repo: 'web',
        cwd: '.',
        passed: false,
        details: "Repo 'web' is not selected for this run",
      }),
    ]);
  });

  it('ignores malformed acceptance artifacts through the canonical parser', async () => {
    const runCommand = vi.fn();
    vi.doMock('./executor.js', () => ({ runCommand }));
    const { runVerification } = await import('./verify.js');
    const dir = await mkdtemp(join(tmpdir(), 'agentboard-verify-'));
    const contextDir = join(dir, '.agentboard', 'context');
    mkdirSync(contextDir, { recursive: true });
    writeFileSync(join(contextDir, 'acceptance.json'), JSON.stringify({
      schemaVersion: 2,
      criteria: [{
        id: 'bad',
        description: 'bad criterion',
        check: { type: 'command' },
      }],
    }));

    await expect(runVerification({
      verifyTimeoutMs: 1000,
      graceMs: 100,
      maxOutputBytes: 1000,
      cwd: dir,
      env: {},
      contextDir,
      selectedRepoKey: 'default',
    })).resolves.toBeUndefined();
    expect(runCommand).not.toHaveBeenCalled();
  });
});
