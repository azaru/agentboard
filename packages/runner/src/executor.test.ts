import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';

import { runCommand } from './executor.js';

const scratchRoot = '/private/tmp/claude-501/-Users-azaru-Documents-projects-tickets/3cc0bfc2-b5c1-4d03-90b1-87bd128685ac/scratchpad';
const scratchDirs: string[] = [];

function makeScratchDir(name: string): string {
  const dir = join(scratchRoot, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  scratchDirs.push(dir);
  return dir;
}

function pidExists(pid: string): boolean {
  const result = spawnSync('ps', ['-p', pid, '-o', 'pid='], { encoding: 'utf8' });
  return result.status === 0 && result.stdout.trim() === pid;
}

async function waitForPidExit(pid: string): Promise<boolean> {
  const started = Date.now();
  while (Date.now() - started < 1000) {
    if (!pidExists(pid)) return true;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return !pidExists(pid);
}

afterEach(() => {
  for (const dir of scratchDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('runCommand()', () => {
  it('times out a long-running command', async () => {
    const started = Date.now();
    const result = await runCommand({
      command: 'sleep 9999',
      cwd: process.cwd(),
      env: process.env as Record<string, string>,
      timeoutMs: 150,
      graceMs: 50,
      maxOutputBytes: 10_000,
    });

    expect(result.timedOut).toBe(true);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('kills child process group (no orphan)', async () => {
    const dir = makeScratchDir('process-group');
    const pidFile = join(dir, 'sleep.pid');

    const result = await runCommand({
      command: `sh -c 'sleep 5 & BGPID=$!; echo $BGPID > "${pidFile}"; echo started; wait $BGPID'`,
      cwd: dir,
      env: process.env as Record<string, string>,
      timeoutMs: 150,
      graceMs: 50,
      maxOutputBytes: 10_000,
    });

    expect(result.timedOut).toBe(true);
    expect(existsSync(pidFile)).toBe(true);
    const pid = readFileSync(pidFile, 'utf8').trim();
    expect(pid).toMatch(/^\d+$/);

    const exited = await waitForPidExit(pid);
    if (!exited) {
      try {
        process.kill(Number(pid), 'SIGKILL');
      } catch {
        // best effort test cleanup
      }
    }
    expect(exited).toBe(true);
  });

  it('truncates massive output', async () => {
    const result = await runCommand({
      command: 'yes | head -c 2000000',
      cwd: process.cwd(),
      env: process.env as Record<string, string>,
      timeoutMs: 5000,
      graceMs: 50,
      maxOutputBytes: 10_000,
    });

    expect(result.truncated).toBe(true);
    expect(Buffer.byteLength(result.stdoutTail, 'utf8')).toBeLessThanOrEqual(10_000);
  });

  it('cancels on abort signal', async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 50);

    const result = await runCommand({
      command: 'sleep 9999',
      cwd: process.cwd(),
      env: process.env as Record<string, string>,
      timeoutMs: 5000,
      graceMs: 50,
      maxOutputBytes: 10_000,
      signal: controller.signal,
    });

    expect(result.cancelled).toBe(true);
  });
});
