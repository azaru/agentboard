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
    });

    expect(verification).toEqual({
      passed: false,
      checks: [{
        id: 'criterion-1',
        name: 'rejects invalid payloads',
        passed: false,
        status: 'failed',
        type: 'command',
        details: 'criterion failed',
      }],
    });
  });
});
