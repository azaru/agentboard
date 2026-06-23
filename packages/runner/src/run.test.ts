import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EventEmitter } from 'node:events';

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

// ---------- executeRun outcome handling ----------

describe('executeRun()', () => {
  let addWorktree: ReturnType<typeof vi.fn>;
  let removeWorktree: ReturnType<typeof vi.fn>;
  let spawn: ReturnType<typeof vi.fn>;
  let existsSync: ReturnType<typeof vi.fn>;
  let readFileSync: ReturnType<typeof vi.fn>;
  let readdirSync: ReturnType<typeof vi.fn>;
  let mkdirSync: ReturnType<typeof vi.fn>;
  let writeFileSync: ReturnType<typeof vi.fn>;

  const config = {
    url: 'http://localhost:4000',
    token: 'ab_token',
    worker: 'runner-1',
    repo: '/repo',
    worktrees: '/tmp/wt',
    poll_interval_seconds: 5,
    max_parallel: 1,
    workflows: {
      implement: { command: 'echo hi' },
    },
  };

  const run = {
    id: '550e8400-e29b-41d4-a716-446655440000',
    taskId: 'task-id',
    task: { key: 'SOFT-1', projectId: 'project-1' },
    workflow: 'implement',
    workflowConfig: {},
    agentProfileSnapshot: {},
    status: 'running',
  };

  function mockSpawnExit(exitCode: number) {
    spawn.mockImplementation(() => {
      const child = new EventEmitter() as EventEmitter & {
        stdout: EventEmitter;
        stderr: EventEmitter;
      };
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      process.nextTick(() => child.emit('close', exitCode));
      return child;
    });
  }

  async function loadExecuteRun() {
    vi.resetModules();
    addWorktree = vi.fn().mockResolvedValue('/tmp/wt/SOFT-1-550e8400');
    removeWorktree = vi.fn().mockResolvedValue(undefined);
    spawn = vi.fn();
    existsSync = vi.fn().mockReturnValue(false);
    readFileSync = vi.fn();
    readdirSync = vi.fn().mockReturnValue([]);
    mkdirSync = vi.fn();
    writeFileSync = vi.fn();

    vi.doMock('./worktree.js', () => ({ addWorktree, removeWorktree }));
    vi.doMock('node:child_process', () => ({ spawn }));
    vi.doMock('node:fs', () => ({
      mkdirSync,
      writeFileSync,
      existsSync,
      readFileSync,
      readdirSync,
    }));

    return import('./run.js');
  }

  function makeApi() {
    return {
      getTask: vi.fn().mockResolvedValue({ title: 'Task title', description: 'Task description' }),
      getContext: vi.fn().mockResolvedValue({ docs: [] }),
      getComments: vi.fn().mockResolvedValue([]),
      getWorkItem: vi.fn().mockResolvedValue({
        run,
        task: { key: 'SOFT-1', projectId: 'project-1', title: 'Task title', description: 'Task description' },
        workflowConfig: {},
        agentProfileSnapshot: {},
        contextDocs: [],
        comments: [],
        conversation: [],
        previousRuns: [],
      }),
      finishRun: vi.fn().mockResolvedValue(undefined),
      releaseProjectTask: vi.fn().mockResolvedValue(undefined),
      addComment: vi.fn().mockResolvedValue(undefined),
    };
  }

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('sends worker and removes worktree after a succeeded run', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    mockSpawnExit(0);

    await executeRun(api as never, config, run);

    expect(api.finishRun).toHaveBeenCalledWith(run.id, expect.objectContaining({
      worker: 'runner-1',
      status: 'succeeded',
    }));
    expect(removeWorktree).toHaveBeenCalledWith({
      repoPath: '/repo',
      worktreeDir: '/tmp/wt/SOFT-1-550e8400',
    });
    expect(api.releaseProjectTask).toHaveBeenCalledWith('project-1', 'SOFT-1', 'runner-1');
  });

  it('writes gathered context evidence into context.md', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    api.getWorkItem.mockResolvedValueOnce({
      run,
      task: { key: 'SOFT-1', projectId: 'project-1', title: 'Task title', description: 'Task description' },
      workflowConfig: {},
      agentProfileSnapshot: {},
      contextDocs: [],
      contextEvidence: [{
        sourceKey: 'similar_tasks',
        provider: 'agentboard-context',
        kind: 'task',
        title: 'SOFT-2: Prior task',
        content: 'Prior implementation notes',
        metadata: { taskKey: 'SOFT-2' },
      }],
      comments: [],
      conversation: [],
      previousRuns: [],
    });
    mockSpawnExit(0);

    await executeRun(api as never, config, run);

    const contextWrite = writeFileSync.mock.calls.find(([file]) =>
      String(file).endsWith('/.agentboard/context.md')
    );
    expect(contextWrite?.[1]).toContain('## Context evidence');
    expect(contextWrite?.[1]).toContain('### SOFT-2: Prior task');
    expect(contextWrite?.[1]).toContain('Source: similar_tasks');
    expect(contextWrite?.[1]).toContain('Prior implementation notes');
  });

  it('removes worktree after reporting waiting_on_human', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    mockSpawnExit(1);
    existsSync.mockImplementation((file: string) => file.endsWith('waiting-on-human'));
    readFileSync.mockReturnValue('Need acceptance criteria');

    await executeRun(api as never, config, run);

    expect(api.addComment).not.toHaveBeenCalled();
    expect(api.finishRun).toHaveBeenCalledWith(run.id, expect.objectContaining({
      worker: 'runner-1',
      status: 'waiting_on_human',
      comments: [{ body: 'Need acceptance criteria' }],
    }));
    expect(removeWorktree).toHaveBeenCalledOnce();
  });

  it('keeps worktree after a failed run', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    mockSpawnExit(2);

    await executeRun(api as never, config, run);

    expect(api.finishRun).toHaveBeenCalledWith(run.id, expect.objectContaining({
      worker: 'runner-1',
      status: 'failed',
    }));
    expect(removeWorktree).not.toHaveBeenCalled();
    expect(api.releaseProjectTask).toHaveBeenCalledWith('project-1', 'SOFT-1', 'runner-1');
  });

  it('fails the run when project id is unavailable', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    const runWithoutProject = {
      ...run,
      task: { key: 'SOFT-1' },
    };

    await executeRun(api as never, config, runWithoutProject as never);

    expect(api.releaseProjectTask).not.toHaveBeenCalled();
    expect(api.finishRun).toHaveBeenCalledWith(run.id, {
      worker: 'runner-1',
      status: 'failed',
      error: 'run task is missing projectId',
    });
  });

  it('does not fail a succeeded run when cleanup fails', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    mockSpawnExit(0);
    removeWorktree.mockRejectedValue(new Error('cleanup failed'));
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(executeRun(api as never, config, run)).resolves.toBeUndefined();

    expect(api.finishRun).toHaveBeenCalledWith(run.id, expect.objectContaining({
      worker: 'runner-1',
      status: 'succeeded',
    }));
    expect(consoleError).toHaveBeenCalledWith(
      expect.stringContaining('Failed to remove worktree'),
    );
  });
});
