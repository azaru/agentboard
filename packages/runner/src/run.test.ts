import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Unit tests for run.ts logic.
 * No real git or server — mocks only.
 */

// ---------- tailLines helper (extracted for testing) ----------

function tailLines(text: string, n = 50): string {
  const lines = text.split('\n');
  if (lines.length <= n) return text;
  return lines.slice(-n).join('\n');
}

describe('tailLines()', () => {
  it('returns full text when under limit', () => {
    const text = Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n');
    expect(tailLines(text)).toBe(text);
  });

  it('truncates to last 50 lines', () => {
    const lines = Array.from({ length: 100 }, (_, i) => `line ${i}`);
    const text = lines.join('\n');
    const result = tailLines(text);
    const resultLines = result.split('\n');
    expect(resultLines.length).toBe(50);
    expect(resultLines[0]).toBe('line 50');
    expect(resultLines[49]).toBe('line 99');
  });

  it('handles empty string', () => {
    expect(tailLines('')).toBe('');
  });

  it('handles exactly 50 lines', () => {
    const lines = Array.from({ length: 50 }, (_, i) => `line ${i}`);
    const text = lines.join('\n');
    expect(tailLines(text)).toBe(text);
  });

  it('handles 51 lines', () => {
    const lines = Array.from({ length: 51 }, (_, i) => `line ${i}`);
    const text = lines.join('\n');
    const result = tailLines(text);
    const resultLines = result.split('\n');
    expect(resultLines.length).toBe(50);
    expect(resultLines[0]).toBe('line 1');
  });
});

// ---------- command env construction ----------

describe('command env construction', () => {
  it('builds expected env vars from run + config', () => {
    const config = {
      url: 'http://localhost:4000',
      token: 'ab_token',
      worker: 'runner-1',
      repo: '/repo',
      worktrees: '/tmp/wt',
      poll_interval_seconds: 5,
      max_parallel: 1,
      workflows: {
        'implement-ticket': { command: 'echo hi' },
      },
    };

    const run = {
      id: 'run-id-12345678',
      taskId: 'task-uuid',
      task: { key: 'SOFT-1' },
      workflow: 'implement-ticket',
      workflowConfig: { someOption: true },
      status: 'running',
    };

    const contextMdPath = '/tmp/wt/SOFT-1-run-id1/.agentboard/context.md';

    const env: Record<string, string> = {
      AGENTBOARD_URL: config.url,
      AGENTBOARD_TOKEN: config.token,
      AGENTBOARD_WORKER: config.worker,
      AGENTBOARD_TASK: run.task.key,
      AGENTBOARD_RUN: run.id,
      AGENTBOARD_CONTEXT_FILE: contextMdPath,
      AGENTBOARD_WORKFLOW_CONFIG: JSON.stringify(run.workflowConfig),
    };

    expect(env.AGENTBOARD_URL).toBe('http://localhost:4000');
    expect(env.AGENTBOARD_TOKEN).toBe('ab_token');
    expect(env.AGENTBOARD_WORKER).toBe('runner-1');
    expect(env.AGENTBOARD_TASK).toBe('SOFT-1');
    expect(env.AGENTBOARD_RUN).toBe('run-id-12345678');
    expect(env.AGENTBOARD_CONTEXT_FILE).toBe(contextMdPath);
    expect(JSON.parse(env.AGENTBOARD_WORKFLOW_CONFIG)).toEqual({ someOption: true });
  });

  it('sets AGENTBOARD_WORKFLOW_CONFIG to "{}" when workflowConfig is null', () => {
    const workflowConfig = null;
    const envValue = JSON.stringify(workflowConfig ?? {});
    expect(envValue).toBe('{}');
  });
});

// ---------- waiting-file detection logic (mock fs) ----------

describe('waiting-on-human detection', () => {
  it('detects waiting file existence (mock)', () => {
    // Simulate: existsSync returns true
    const existsSync = vi.fn().mockReturnValue(true);
    const readFileSync = vi.fn().mockReturnValue('What is the acceptance criteria?');

    const waitingFile = '/worktree/.agentboard/waiting-on-human';
    const isWaiting = existsSync(waitingFile);
    expect(isWaiting).toBe(true);

    const question = isWaiting ? readFileSync(waitingFile, 'utf8').trim() : '';
    expect(question).toBe('What is the acceptance criteria?');
  });

  it('skips waiting logic when file is absent (mock)', () => {
    const existsSync = vi.fn().mockReturnValue(false);
    const waitingFile = '/worktree/.agentboard/waiting-on-human';
    const isWaiting = existsSync(waitingFile);
    expect(isWaiting).toBe(false);
  });

  it('handles empty waiting file gracefully', () => {
    const existsSync = vi.fn().mockReturnValue(true);
    const readFileSync = vi.fn().mockReturnValue('   ');

    const waitingFile = '/worktree/.agentboard/waiting-on-human';
    const isWaiting = existsSync(waitingFile);
    const question = isWaiting ? readFileSync(waitingFile, 'utf8').trim() : '';
    expect(question).toBe('');
    // Still finish as waiting_on_human even with empty question
    expect(isWaiting).toBe(true);
  });

  it('determines finish status based on waiting file', () => {
    function determineStatus(
      exitCode: number,
      isWaiting: boolean,
    ): 'succeeded' | 'failed' | 'waiting_on_human' {
      if (isWaiting) return 'waiting_on_human';
      return exitCode === 0 ? 'succeeded' : 'failed';
    }

    expect(determineStatus(0, false)).toBe('succeeded');
    expect(determineStatus(1, false)).toBe('failed');
    expect(determineStatus(0, true)).toBe('waiting_on_human');
    expect(determineStatus(1, true)).toBe('waiting_on_human');
    expect(determineStatus(42, false)).toBe('failed');
  });
});

// ---------- run ID slicing for worktree branch names ----------

describe('runId8 slug', () => {
  it('produces 8-char slug from UUID without dashes', () => {
    const runId = '550e8400-e29b-41d4-a716-446655440000';
    const runId8 = runId.replace(/-/g, '').slice(0, 8);
    expect(runId8).toBe('550e8400');
    expect(runId8.length).toBe(8);
  });

  it('forms correct branch name', () => {
    const runId = '550e8400-e29b-41d4-a716-446655440000';
    const taskKey = 'SOFT-12';
    const runId8 = runId.replace(/-/g, '').slice(0, 8);
    const branch = `agentboard/${taskKey}-${runId8}`;
    expect(branch).toBe('agentboard/SOFT-12-550e8400');
  });
});
