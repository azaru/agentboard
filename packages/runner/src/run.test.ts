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

// ---------- executeRun outcome handling ----------

describe('executeRun()', () => {
  let addWorktree: ReturnType<typeof vi.fn>;
  let removeWorktree: ReturnType<typeof vi.fn>;
  let commitAndPushBranch: ReturnType<typeof vi.fn>;
  let listWorktreeChanges: ReturnType<typeof vi.fn>;
  let runCommand: ReturnType<typeof vi.fn>;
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
    timeoutSeconds: 3600,
    graceSeconds: 10,
    maxOutputBytes: 5_000_000,
    workflows: {
      implement: { command: 'echo hi' },
    },
    git: {
      remote: 'origin',
      branchTemplate: 'agentboard/{taskKey}-{runId}',
      commitMessageTemplate: '{taskKey}: {taskTitle}\n\nAgentBoard run {runId} ({workflow}).',
      pushOnSuccess: true,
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

  function mockCommandResult(exitCode: number) {
    runCommand.mockResolvedValue({
      exitCode,
      stdoutTail: '',
      stderrTail: '',
      timedOut: false,
      cancelled: false,
      truncated: false,
    });
  }

  function commandResult(input: {
    exitCode: number;
    stdoutTail?: string;
    stderrTail?: string;
    timedOut?: boolean;
    cancelled?: boolean;
    truncated?: boolean;
  }) {
    return {
      exitCode: input.exitCode,
      stdoutTail: input.stdoutTail ?? '',
      stderrTail: input.stderrTail ?? '',
      timedOut: input.timedOut ?? false,
      cancelled: input.cancelled ?? false,
      truncated: input.truncated ?? false,
    };
  }

  async function loadExecuteRun() {
    vi.resetModules();
    addWorktree = vi.fn().mockResolvedValue({
      worktreeDir: '/tmp/wt/SOFT-1-550e8400',
      branch: 'agentboard/SOFT-1-550e8400',
      baseBranch: 'main',
      baseRef: 'main',
    });
    removeWorktree = vi.fn().mockResolvedValue(undefined);
    commitAndPushBranch = vi.fn().mockResolvedValue({
      branch: 'agentboard/SOFT-1-550e8400',
      sha: 'abc1234',
      remoteUrl: 'https://github.com/acme/api.git',
      baseBranch: 'main',
    });
    listWorktreeChanges = vi.fn().mockResolvedValue([]);
    runCommand = vi.fn();
    existsSync = vi.fn().mockReturnValue(false);
    readFileSync = vi.fn();
    readdirSync = vi.fn().mockReturnValue([]);
    mkdirSync = vi.fn();
    writeFileSync = vi.fn();

    vi.doMock('./worktree.js', () => ({ addWorktree, removeWorktree, commitAndPushBranch, listWorktreeChanges }));
    vi.doMock('./executor.js', () => ({ runCommand }));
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
      recordRunDeliveredContext: vi.fn().mockResolvedValue({}),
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
    mockCommandResult(0);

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

  it('commits, pushes and reports head on a succeeded run', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    mockCommandResult(0);

    await executeRun(api as never, config, run);

    expect(commitAndPushBranch).toHaveBeenCalledWith(expect.objectContaining({
      worktreeDir: '/tmp/wt/SOFT-1-550e8400',
      branch: 'agentboard/SOFT-1-550e8400',
      baseBranch: 'main',
      baseRef: 'main',
      remote: 'origin',
      push: true,
    }));
    expect(api.finishRun).toHaveBeenCalledWith(run.id, expect.objectContaining({
      status: 'succeeded',
      head: { branch: 'agentboard/SOFT-1-550e8400', sha: 'abc1234', remoteUrl: 'https://github.com/acme/api.git', baseBranch: 'main' },
    }));
  });

  it('uses configured git baseBranch for worktree setup and push comparison', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    addWorktree.mockResolvedValueOnce({
      worktreeDir: '/tmp/wt/SOFT-1-550e8400',
      branch: 'agentboard/SOFT-1-550e8400',
      baseBranch: 'develop',
      baseRef: 'origin/develop',
    });
    commitAndPushBranch.mockResolvedValueOnce({
      branch: 'agentboard/SOFT-1-550e8400',
      sha: 'abc1234',
      remoteUrl: 'https://github.com/acme/api.git',
      baseBranch: 'develop',
    });
    mockCommandResult(0);

    await executeRun(api as never, {
      ...config,
      git: { ...config.git, baseBranch: 'develop' },
    }, run);

    expect(addWorktree).toHaveBeenCalledWith(expect.objectContaining({
      remote: 'origin',
      baseBranch: 'develop',
    }));
    expect(commitAndPushBranch).toHaveBeenCalledWith(expect.objectContaining({
      baseBranch: 'develop',
      baseRef: 'origin/develop',
    }));
    expect(api.finishRun).toHaveBeenCalledWith(run.id, expect.objectContaining({
      head: expect.objectContaining({ baseBranch: 'develop' }),
    }));
  });

  it('falls back to failed and cleans up when reporting success is rejected', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    api.finishRun
      .mockRejectedValueOnce(new Error('HTTP 422'))
      .mockResolvedValueOnce(undefined);
    mockCommandResult(0);

    await executeRun(api as never, config, run);

    expect(api.finishRun).toHaveBeenCalledTimes(2);
    expect(api.finishRun).toHaveBeenNthCalledWith(1, run.id, expect.objectContaining({
      status: 'succeeded',
    }));
    expect(api.finishRun).toHaveBeenNthCalledWith(2, run.id, expect.objectContaining({
      status: 'failed',
      error: 'runner failed to report succeeded: HTTP 422',
      output: expect.objectContaining({
        finish_report_failed: true,
        attempted_status: 'succeeded',
        finish_error: 'HTTP 422',
      }),
    }));
    expect(removeWorktree).toHaveBeenCalledWith({
      repoPath: '/repo',
      worktreeDir: '/tmp/wt/SOFT-1-550e8400',
    });
    expect(api.releaseProjectTask).toHaveBeenCalledWith('project-1', 'SOFT-1', 'runner-1');
  });

  it('defaults clarify workflow to artifacts_only and succeeds without commit or head', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    const clarifyRun = { ...run, workflow: 'clarify' };
    const clarifyConfig = {
      ...config,
      workflows: {
        clarify: { command: 'echo clarify' },
      },
    };
    mockCommandResult(0);
    listWorktreeChanges.mockResolvedValue([
      { status: '??', path: '.agentboard/context.md' },
      { status: '??', path: '.agentboard/run.json' },
      { status: '??', path: '.agentboard/artifacts/refined-spec.md' },
      { status: '??', path: '.agentboard/usage.json' },
    ]);

    await executeRun(api as never, clarifyConfig, clarifyRun);

    expect(commitAndPushBranch).not.toHaveBeenCalled();
    const finishArg = api.finishRun.mock.calls[0]?.[1];
    expect(finishArg.status).toBe('succeeded');
    expect(finishArg.head).toBeUndefined();
    expect(finishArg.output.mutation_policy).toBe('artifacts_only');
  });

  it('fails artifact-only workflow when code changes are present', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    const clarifyRun = { ...run, workflow: 'clarify' };
    const clarifyConfig = {
      ...config,
      workflows: {
        clarify: { command: 'echo clarify', mutationPolicy: 'artifacts_only' as const },
      },
    };
    mockCommandResult(0);
    listWorktreeChanges.mockResolvedValue([
      { status: '??', path: '.agentboard/context.md' },
      { status: ' M', path: 'src/app.ts' },
    ]);

    await executeRun(api as never, clarifyConfig, clarifyRun);

    expect(commitAndPushBranch).not.toHaveBeenCalled();
    expect(api.finishRun).toHaveBeenCalledWith(run.id, expect.objectContaining({
      status: 'failed',
      error: expect.stringContaining("mutation policy 'artifacts_only' forbids"),
      output: expect.objectContaining({
        mutation_policy: 'artifacts_only',
        mutation_policy_violations: ['src/app.ts'],
      }),
    }));
    expect(api.releaseProjectTask).toHaveBeenCalledWith('project-1', 'SOFT-1', 'runner-1');
  });

  it('allows waiting-on-human in artifact-only workflow without commit or release', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    const clarifyRun = { ...run, workflow: 'clarify' };
    const clarifyConfig = {
      ...config,
      workflows: {
        clarify: { command: 'echo clarify', mutationPolicy: 'artifacts_only' as const },
      },
    };
    mockCommandResult(1);
    existsSync.mockImplementation((file: string) => file.endsWith('waiting-on-human'));
    readFileSync.mockReturnValue('Which customer segment is in scope?');
    listWorktreeChanges.mockResolvedValue([
      { status: '??', path: '.agentboard/context.md' },
      { status: '??', path: '.agentboard/waiting-on-human' },
    ]);

    await executeRun(api as never, clarifyConfig, clarifyRun);

    expect(commitAndPushBranch).not.toHaveBeenCalled();
    expect(api.releaseProjectTask).not.toHaveBeenCalled();
    expect(api.finishRun).toHaveBeenCalledWith(run.id, expect.objectContaining({
      status: 'waiting_on_human',
      comments: [{ body: 'Which customer segment is in scope?' }],
      output: expect.objectContaining({
        mutation_policy: 'artifacts_only',
      }),
    }));
  });

  it('releases waiting-on-human runs when fallback finish marks them failed', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    api.finishRun
      .mockRejectedValueOnce(new Error('HTTP 422'))
      .mockResolvedValueOnce(undefined);
    const clarifyRun = { ...run, workflow: 'clarify' };
    const clarifyConfig = {
      ...config,
      workflows: {
        clarify: { command: 'echo clarify', mutationPolicy: 'artifacts_only' as const },
      },
    };
    mockCommandResult(1);
    existsSync.mockImplementation((file: string) => file.endsWith('waiting-on-human'));
    readFileSync.mockReturnValue('Which customer segment is in scope?');
    listWorktreeChanges.mockResolvedValue([
      { status: '??', path: '.agentboard/context.md' },
      { status: '??', path: '.agentboard/waiting-on-human' },
    ]);

    await executeRun(api as never, clarifyConfig, clarifyRun);

    expect(api.finishRun).toHaveBeenCalledTimes(2);
    expect(api.finishRun).toHaveBeenNthCalledWith(1, run.id, expect.objectContaining({
      status: 'waiting_on_human',
    }));
    expect(api.finishRun).toHaveBeenNthCalledWith(2, run.id, expect.objectContaining({
      status: 'failed',
      error: 'runner failed to report waiting_on_human: HTTP 422',
    }));
    expect(removeWorktree).toHaveBeenCalledWith({
      repoPath: '/repo',
      worktreeDir: '/tmp/wt/SOFT-1-550e8400',
    });
    expect(api.releaseProjectTask).toHaveBeenCalledWith('project-1', 'SOFT-1', 'runner-1');
  });

  it('selects repo per task metadata for worktree, push, command env and cleanup', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    api.getWorkItem.mockResolvedValueOnce({
      run,
      task: {
        key: 'SOFT-1',
        projectId: 'project-1',
        title: 'Task title',
        description: 'Task description',
        metadata: { repo: 'web' },
      },
      workflowConfig: {},
      agentProfileSnapshot: {},
      contextDocs: [],
      comments: [],
      conversation: [],
      previousRuns: [],
    });
    mockCommandResult(0);
    const multiRepoConfig = {
      ...config,
      repos: [
        { key: 'api', path: '/repos/api', worktrees: '/tmp/wt/api', workflows: [], git: config.git },
        {
          key: 'web',
          path: '/repos/web',
          worktrees: '/tmp/wt/web',
          workflows: [],
          git: {
            ...config.git,
            remote: 'upstream',
            branchTemplate: 'web/{taskKey}-{runId}',
            pushOnSuccess: false,
          },
        },
      ],
      defaultRepo: 'api',
      workflows: {
        implement: { command: 'echo hi' },
      },
    };

    await executeRun(api as never, multiRepoConfig, run);

    expect(addWorktree).toHaveBeenCalledWith(expect.objectContaining({
      repoPath: '/repos/web',
      worktreesDir: '/tmp/wt/web',
      repoKey: 'web',
      branchTemplate: 'web/{taskKey}-{runId}',
      remote: 'upstream',
    }));
    expect(commitAndPushBranch).toHaveBeenCalledWith(expect.objectContaining({
      remote: 'upstream',
      push: false,
    }));
    expect(removeWorktree).toHaveBeenCalledWith({
      repoPath: '/repos/web',
      worktreeDir: '/tmp/wt/SOFT-1-550e8400',
    });
    expect(runCommand).toHaveBeenCalledWith(expect.objectContaining({
      env: expect.objectContaining({
        AGENTBOARD_REPO_KEY: 'web',
        AGENTBOARD_REPO_PATH: '/repos/web',
        AGENTBOARD_REPO_REASON: 'task_metadata',
      }),
    }));
    expect(api.finishRun).toHaveBeenCalledWith(run.id, expect.objectContaining({
      output: expect.objectContaining({
        selected_repo: expect.objectContaining({
          key: 'web',
          path: '/repos/web',
          reason: 'task_metadata',
        }),
      }),
    }));
  });

  it('selects repo from technical-scope.json when no metadata or workflow mapping selects one', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    api.getWorkItem.mockResolvedValueOnce({
      run,
      task: {
        key: 'SOFT-1',
        projectId: 'project-1',
        title: 'Task title',
        description: 'Task description',
        metadata: {},
      },
      workflowConfig: {},
      agentProfileSnapshot: {},
      contextDocs: [{
        name: 'technical-scope.json',
        content: JSON.stringify(technicalScope('runner', 'packages/runner/src/**')),
      }],
      comments: [],
      conversation: [],
      previousRuns: [],
    });
    mockCommandResult(0);
    const multiRepoConfig = {
      ...config,
      repos: [
        { key: 'api', path: '/repos/api', worktrees: '/tmp/wt/api', workflows: [], git: config.git },
        { key: 'runner', path: '/repos/runner', worktrees: '/tmp/wt/runner', workflows: [], git: config.git },
      ],
      defaultRepo: 'api',
      workflows: {
        implement: { command: 'echo hi' },
      },
    };

    await executeRun(api as never, multiRepoConfig, run);

    expect(addWorktree).toHaveBeenCalledWith(expect.objectContaining({
      repoPath: '/repos/runner',
      worktreesDir: '/tmp/wt/runner',
      repoKey: 'runner',
    }));
    expect(runCommand).toHaveBeenCalledWith(expect.objectContaining({
      env: expect.objectContaining({
        AGENTBOARD_REPO_KEY: 'runner',
        AGENTBOARD_REPO_REASON: 'technical_scope',
        AGENTBOARD_TECHNICAL_SCOPE_FILE: '/tmp/wt/SOFT-1-550e8400/.agentboard/context/technical-scope.json',
      }),
    }));
    const env = runCommand.mock.calls[0]?.[0].env;
    expect(JSON.parse(env.AGENTBOARD_TECHNICAL_SCOPE_JSON)).toEqual({
      repo: 'runner',
      affectedRepos: [{ repo: 'runner', reason: 'runner changes', confidence: 'high' }],
      components: [{ repo: 'runner', pathGlob: 'packages/runner/src/**', type: 'application' }],
      noGoZones: ['packages/runner/src/legacy/**'],
    });
    const runMetadataWrite = writeFileSync.mock.calls.find(([file]) =>
      String(file).endsWith('/.agentboard/run.json')
    );
    expect(JSON.parse(String(runMetadataWrite?.[1]))).toMatchObject({
      repository: {
        key: 'runner',
        reason: 'technical_scope',
      },
      technicalScope: {
        repo: 'runner',
        affectedRepos: [{ repo: 'runner', reason: 'runner changes', confidence: 'high' }],
        components: [{ repo: 'runner', pathGlob: 'packages/runner/src/**', type: 'application' }],
        noGoZones: ['packages/runner/src/legacy/**'],
      },
    });
    const contextWrite = writeFileSync.mock.calls.find(([file]) =>
      String(file).endsWith('/.agentboard/context.md')
    );
    expect(String(contextWrite?.[1])).toContain('## Technical scope');
    expect(String(contextWrite?.[1])).toContain('"repo": "runner"');
    expect(api.finishRun).toHaveBeenCalledWith(run.id, expect.objectContaining({
      output: expect.objectContaining({
        selected_repo: expect.objectContaining({
          key: 'runner',
          reason: 'technical_scope',
        }),
      }),
    }));
  });

  it('fails a run when fail-mode scopeGuard sees changes outside technical scope', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    api.getWorkItem.mockResolvedValueOnce({
      run,
      task: { key: 'SOFT-1', projectId: 'project-1', title: 'Task title', description: 'Task description' },
      workflowConfig: { scopeGuard: { mode: 'fail' } },
      agentProfileSnapshot: {},
      contextDocs: [{
        name: 'technical-scope.json',
        content: JSON.stringify({
          schemaVersion: 1,
          affectedRepos: [{ repo: 'default', reason: 'default repo changes', confidence: 'high' }],
          components: [{ repo: 'default', pathGlob: 'packages/runner/src/**', type: 'runner' }],
          noGoZones: ['packages/runner/src/generated'],
        }),
      }],
      comments: [],
      conversation: [],
      previousRuns: [],
    });
    mockCommandResult(0);
    listWorktreeChanges.mockResolvedValue([
      { status: ' M', path: 'packages/runner/src/run.ts' },
      { status: ' M', path: 'packages/core/src/tasks.ts' },
      { status: ' M', path: 'packages/runner/src/generated/schema.ts' },
    ]);

    await executeRun(api as never, config, run);

    expect(commitAndPushBranch).not.toHaveBeenCalled();
    expect(api.finishRun).toHaveBeenCalledWith(run.id, expect.objectContaining({
      status: 'failed',
      error: expect.stringContaining('scope guard failed'),
      output: expect.objectContaining({
        scope_guard: expect.objectContaining({
          mode: 'fail',
          status: 'failed',
          violations: [
            { path: 'packages/core/src/tasks.ts', reason: 'outside_components' },
            {
              path: 'packages/runner/src/generated/schema.ts',
              reason: 'no_go_zone',
              matched: 'packages/runner/src/generated',
            },
          ],
        }),
      }),
    }));
    expect(api.releaseProjectTask).toHaveBeenCalledWith('project-1', 'SOFT-1', 'runner-1');
  });

  it('reports warn-mode scopeGuard violations without blocking success', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    api.getWorkItem.mockResolvedValueOnce({
      run,
      task: { key: 'SOFT-1', projectId: 'project-1', title: 'Task title', description: 'Task description' },
      workflowConfig: { scopeGuard: 'warn' },
      agentProfileSnapshot: {},
      contextDocs: [{
        name: 'technical-scope.json',
        content: JSON.stringify({
          schemaVersion: 1,
          affectedRepos: [{ repo: 'default', reason: 'default repo changes', confidence: 'high' }],
          components: [{ repo: 'default', pathGlob: 'packages/runner/src/**', type: 'runner' }],
          noGoZones: [],
        }),
      }],
      comments: [],
      conversation: [],
      previousRuns: [],
    });
    mockCommandResult(0);
    listWorktreeChanges.mockResolvedValue([
      { status: ' M', path: 'packages/core/src/tasks.ts' },
    ]);

    await executeRun(api as never, config, run);

    expect(warn).toHaveBeenCalledWith(expect.stringContaining('scope guard warning'));
    expect(commitAndPushBranch).toHaveBeenCalledOnce();
    expect(api.finishRun).toHaveBeenCalledWith(run.id, expect.objectContaining({
      status: 'succeeded',
      output: expect.objectContaining({
        scope_guard: expect.objectContaining({
          mode: 'warn',
          status: 'warned',
          violations: [{ path: 'packages/core/src/tasks.ts', reason: 'outside_components' }],
        }),
      }),
    }));
  });

  it('selects repo from technical scope context when metadata and workflow do not choose one', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    api.getWorkItem.mockResolvedValueOnce({
      run,
      task: {
        key: 'SOFT-1',
        projectId: 'project-1',
        title: 'Task title',
        description: 'Task description',
        metadata: {},
      },
      workflowConfig: {},
      agentProfileSnapshot: {},
      contextDocs: [{ name: 'technical-scope.json', content: JSON.stringify(technicalScope('web', 'apps/web/**')) }],
      comments: [],
      conversation: [],
      previousRuns: [],
    });
    mockCommandResult(0);
    const multiRepoConfig = {
      ...config,
      repos: [
        { key: 'api', path: '/repos/api', worktrees: '/tmp/wt/api', workflows: [], git: config.git },
        { key: 'web', path: '/repos/web', worktrees: '/tmp/wt/web', workflows: [], git: config.git },
      ],
      defaultRepo: 'api',
      workflows: {
        implement: { command: 'echo hi' },
      },
    };

    await executeRun(api as never, multiRepoConfig, run);

    expect(addWorktree).toHaveBeenCalledWith(expect.objectContaining({
      repoPath: '/repos/web',
      worktreesDir: '/tmp/wt/web',
      repoKey: 'web',
    }));
    expect(runCommand).toHaveBeenCalledWith(expect.objectContaining({
      env: expect.objectContaining({
        AGENTBOARD_REPO_KEY: 'web',
        AGENTBOARD_REPO_REASON: 'technical_scope',
        AGENTBOARD_TECHNICAL_SCOPE_FILE: '/tmp/wt/SOFT-1-550e8400/.agentboard/context/technical-scope.json',
      }),
    }));
    expect(writeFileSync).toHaveBeenCalledWith(
      '/tmp/wt/SOFT-1-550e8400/.agentboard/run.json',
      expect.stringContaining('"technicalScope"'),
      'utf8',
    );
    expect(api.finishRun).toHaveBeenCalledWith(run.id, expect.objectContaining({
      output: expect.objectContaining({
        selected_repo: expect.objectContaining({
          key: 'web',
          reason: 'technical_scope',
        }),
      }),
    }));
  });

  it('fails with scopeGuard fail when changes are outside technical scope', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    api.getWorkItem.mockResolvedValueOnce({
      run,
      task: {
        key: 'SOFT-1',
        projectId: 'project-1',
        title: 'Task title',
        description: 'Task description',
        metadata: {},
      },
      workflowConfig: { scopeGuard: 'fail' },
      agentProfileSnapshot: {},
      contextDocs: [{ name: 'technical-scope.json', content: JSON.stringify(technicalScope('default', 'packages/api/**')) }],
      comments: [],
      conversation: [],
      previousRuns: [],
    });
    listWorktreeChanges.mockResolvedValueOnce([{ status: 'M', path: 'packages/web/page.tsx' }]);
    mockCommandResult(0);

    await executeRun(api as never, config, run);

    expect(commitAndPushBranch).not.toHaveBeenCalled();
    expect(api.finishRun).toHaveBeenCalledWith(run.id, expect.objectContaining({
      status: 'failed',
      error: expect.stringContaining('scope guard failed'),
      output: expect.objectContaining({
        scope_guard: expect.objectContaining({
          status: 'failed',
          violations: [expect.objectContaining({
            path: 'packages/web/page.tsx',
            reason: 'outside_components',
          })],
        }),
      }),
    }));
  });

  it('runs verify before push and includes passed verification on success', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    const verifyConfig = {
      ...config,
      workflows: {
        implement: {
          command: 'echo hi',
          verifyCommand: 'pnpm test',
          verifyTimeoutSeconds: 120,
        },
      },
    };
    runCommand
      .mockResolvedValueOnce(commandResult({ exitCode: 0, stdoutTail: 'agent ok' }))
      .mockResolvedValueOnce(commandResult({ exitCode: 0, stdoutTail: 'verify ok' }));

    await executeRun(api as never, verifyConfig, run);

    expect(runCommand).toHaveBeenNthCalledWith(2, expect.objectContaining({
      command: 'pnpm test',
      cwd: '/tmp/wt/SOFT-1-550e8400',
      timeoutMs: 120_000,
      graceMs: 10_000,
      maxOutputBytes: 5_000_000,
    }));
    expect(commitAndPushBranch).toHaveBeenCalledOnce();
    expect(api.finishRun).toHaveBeenCalledWith(run.id, expect.objectContaining({
      status: 'succeeded',
      head: { branch: 'agentboard/SOFT-1-550e8400', sha: 'abc1234', remoteUrl: 'https://github.com/acme/api.git', baseBranch: 'main' },
      verification: expect.objectContaining({
        passed: true,
        command: 'pnpm test',
        exitCode: 0,
        timedOut: false,
        stdoutTail: 'verify ok',
        stderrTail: '',
        durationMs: expect.any(Number),
      }),
    }));
  });

  function technicalScope(repo: string, pathGlob: string) {
    return {
      schemaVersion: 1,
      affectedRepos: [{ repo, reason: `${repo} changes`, confidence: 'high' }],
      components: [{ repo, pathGlob, type: 'application' }],
      owners: ['platform'],
      reviewers: ['tech-lead'],
      risks: ['Regression risk'],
      noGoZones: [`${pathGlob.replace('/**', '')}/legacy/**`],
      verificationPlan: [{ acceptanceId: 'tests-pass', repo, command: 'pnpm test' }],
      implementationNotes: `Keep changes inside ${pathGlob}.`,
    };
  }

  it('signs verification results when attestation is configured', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    const verifyConfig = {
      ...config,
      verificationAttestation: { keyId: 'runner-key', secret: 'shared-secret' },
      workflows: {
        implement: {
          command: 'echo hi',
          verifyCommand: 'pnpm test',
        },
      },
    };
    runCommand
      .mockResolvedValueOnce(commandResult({ exitCode: 0, stdoutTail: 'agent ok' }))
      .mockResolvedValueOnce(commandResult({ exitCode: 0, stdoutTail: 'verify ok' }));

    await executeRun(api as never, verifyConfig, run);

    const finishArg = api.finishRun.mock.calls[0]?.[1];
    expect(finishArg.verification.attestation).toMatchObject({
      type: 'hmac_sha256',
      keyId: 'runner-key',
      payloadHash: expect.any(String),
      signature: expect.any(String),
    });
  });

  it('runs the command selected by agent profile executorKey for the same workflow', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    api.getWorkItem.mockResolvedValueOnce({
      run,
      task: { key: 'SOFT-1', projectId: 'project-1', title: 'Task title', description: 'Task description' },
      workflowConfig: {},
      agentProfileSnapshot: {
        key: 'codex-cli',
        executorKey: 'codex-cli',
      },
      contextDocs: [],
      comments: [],
      conversation: [],
      previousRuns: [],
    });
    mockCommandResult(0);
    const byoAgentConfig = {
      ...config,
      workflows: {
        implement: {
          command: 'node scripts/default-agent.js',
          verifyCommand: 'pnpm test',
        },
      },
      agentExecutors: {
        'codex-cli': {
          command: 'codex exec --cd "$PWD" "$(cat "$AGENTBOARD_CONTEXT_FILE")"',
          timeoutSeconds: 900,
        },
      },
    };

    await executeRun(api as never, byoAgentConfig, run);

    expect(runCommand).toHaveBeenNthCalledWith(1, expect.objectContaining({
      command: 'codex exec --cd "$PWD" "$(cat "$AGENTBOARD_CONTEXT_FILE")"',
      timeoutMs: 900_000,
      env: expect.objectContaining({
        AGENTBOARD_COMMAND_SOURCE: 'agent_executor',
        AGENTBOARD_AGENT_EXECUTOR_KEY: 'codex-cli',
        AGENTBOARD_AGENT_PROFILE: JSON.stringify({
          key: 'codex-cli',
          executorKey: 'codex-cli',
        }),
      }),
    }));
    expect(runCommand).toHaveBeenNthCalledWith(2, expect.objectContaining({
      command: 'pnpm test',
    }));
    expect(api.finishRun).toHaveBeenCalledWith(run.id, expect.objectContaining({
      status: 'succeeded',
      output: expect.objectContaining({
        selected_agent_executor: {
          key: 'codex-cli',
          source: 'agent_executor',
        },
      }),
    }));
  });

  it('reports usage from .agentboard/usage.json', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    mockCommandResult(0);
    existsSync.mockImplementation((file: string) => file.endsWith('/.agentboard/usage.json'));
    readFileSync.mockImplementation((file: string) => {
      if (file.endsWith('/.agentboard/usage.json')) {
        return JSON.stringify({
          tokens: { input: 100, output: 50, total: 150 },
          cost: { amount: 0.1, currency: 'USD' },
          latencyMs: 1200,
          source: 'codex-cli',
        });
      }
      throw new Error('unexpected read');
    });

    await executeRun(api as never, config, run);

    expect(api.finishRun).toHaveBeenCalledWith(run.id, expect.objectContaining({
      usage: {
        tokens: { input: 100, output: 50, total: 150 },
        cost: { amount: 0.1, currency: 'USD' },
        latencyMs: 1200,
        source: 'codex-cli',
      },
    }));
  });

  it('fails without head when verify fails', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    const verifyConfig = {
      ...config,
      workflows: {
        implement: {
          command: 'echo hi',
          verifyCommand: 'pnpm test',
        },
      },
    };
    runCommand
      .mockResolvedValueOnce(commandResult({ exitCode: 0, stdoutTail: 'agent ok' }))
      .mockResolvedValueOnce(commandResult({ exitCode: 1, stdoutTail: 'verify fail', stderrTail: 'bad test' }));

    await executeRun(api as never, verifyConfig, run);

    expect(commitAndPushBranch).not.toHaveBeenCalled();
    expect(api.finishRun).toHaveBeenCalledWith(run.id, expect.objectContaining({
      status: 'failed',
      error: 'verification failed',
      verification: expect.objectContaining({
        passed: false,
        command: 'pnpm test',
        exitCode: 1,
        timedOut: false,
        stdoutTail: 'verify fail',
        stderrTail: 'bad test',
      }),
    }));
    expect(api.finishRun.mock.calls[0]?.[1].head).toBeUndefined();
    expect(removeWorktree).toHaveBeenCalledOnce();
    expect(api.releaseProjectTask).toHaveBeenCalledWith('project-1', 'SOFT-1', 'runner-1');
  });

  it('fails without head when a command criterion fails', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    const verifyConfig = {
      ...config,
      workflows: {
        implement: {
          command: 'echo hi',
          verifyCommand: 'pnpm test',
        },
      },
    };
    readFileSync.mockImplementation((file: string) => {
      if (file.endsWith('/.agentboard/context/acceptance.json')) {
        return JSON.stringify({
          schemaVersion: 1,
          criteria: [{
            id: 'criterion-1',
            description: 'rejects invalid payloads',
            check: { type: 'command', command: 'pnpm test invalid-payloads' },
          }],
        });
      }
      throw new Error('ENOENT');
    });
    runCommand
      .mockResolvedValueOnce(commandResult({ exitCode: 0, stdoutTail: 'agent ok' }))
      .mockResolvedValueOnce(commandResult({ exitCode: 0, stdoutTail: 'verify ok' }))
      .mockResolvedValueOnce(commandResult({ exitCode: 1, stderrTail: 'criterion failed' }));

    await executeRun(api as never, verifyConfig, run);

    const finishArg = api.finishRun.mock.calls[0]?.[1];
    expect(commitAndPushBranch).not.toHaveBeenCalled();
    expect(finishArg.status).toBe('failed');
    expect(finishArg.head).toBeUndefined();
    expect(finishArg.verification.passed).toBe(false);
    expect(finishArg.verification.checks[0]).toEqual({
      id: 'criterion-1',
      name: 'rejects invalid payloads',
      passed: false,
      status: 'failed',
      type: 'command',
      repo: 'default',
      cwd: '.',
      command: 'pnpm test invalid-payloads',
      details: 'criterion failed',
    });
  });

  it('reports manual and test criteria as skipped without blocking', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    const verifyConfig = {
      ...config,
      workflows: {
        implement: {
          command: 'echo hi',
          verifyCommand: 'pnpm test',
        },
      },
    };
    readFileSync.mockImplementation((file: string) => {
      if (file.endsWith('/.agentboard/context/acceptance.json')) {
        return JSON.stringify({
          schemaVersion: 1,
          criteria: [
            {
              id: 'criterion-1',
              description: 'copy is approved',
              check: { type: 'manual', instructions: 'review the copy' },
            },
            {
              id: 'criterion-2',
              description: 'unit selector passes',
              check: { type: 'test', name: 'unit:selector' },
            },
          ],
        });
      }
      throw new Error('ENOENT');
    });
    runCommand
      .mockResolvedValueOnce(commandResult({ exitCode: 0, stdoutTail: 'agent ok' }))
      .mockResolvedValueOnce(commandResult({ exitCode: 0, stdoutTail: 'verify ok' }));

    await executeRun(api as never, verifyConfig, run);

    const finishArg = api.finishRun.mock.calls[0]?.[1];
    expect(runCommand).toHaveBeenCalledTimes(2);
    expect(finishArg.status).toBe('succeeded');
    expect(finishArg.head).toEqual({
      branch: 'agentboard/SOFT-1-550e8400',
      sha: 'abc1234',
      remoteUrl: 'https://github.com/acme/api.git',
      baseBranch: 'main',
    });
    expect(finishArg.verification.passed).toBe(true);
    expect(finishArg.verification.checks).toEqual([
      {
        id: 'criterion-1',
        name: 'copy is approved',
        passed: true,
        status: 'skipped',
        type: 'manual',
        repo: 'default',
        cwd: '.',
        details: 'review the copy',
      },
      {
        id: 'criterion-2',
        name: 'unit selector passes',
        passed: true,
        status: 'skipped',
        type: 'test',
        repo: 'default',
        cwd: '.',
        details: 'test selector — not auto-run by runner',
      },
    ]);
  });

  it('keeps verify command behavior unchanged when acceptance.json is absent', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    const verifyConfig = {
      ...config,
      workflows: {
        implement: {
          command: 'echo hi',
          verifyCommand: 'pnpm test',
        },
      },
    };
    runCommand
      .mockResolvedValueOnce(commandResult({ exitCode: 0, stdoutTail: 'agent ok' }))
      .mockResolvedValueOnce(commandResult({ exitCode: 0, stdoutTail: 'verify ok' }));

    await executeRun(api as never, verifyConfig, run);

    const finishArg = api.finishRun.mock.calls[0]?.[1];
    expect(finishArg.status).toBe('succeeded');
    expect(finishArg.head).toEqual({
      branch: 'agentboard/SOFT-1-550e8400',
      sha: 'abc1234',
      remoteUrl: 'https://github.com/acme/api.git',
      baseBranch: 'main',
    });
    expect(finishArg.verification).toEqual(expect.objectContaining({
      passed: true,
      command: 'pnpm test',
      exitCode: 0,
      timedOut: false,
      stdoutTail: 'verify ok',
      stderrTail: '',
    }));
    expect(finishArg.verification.checks ?? []).toEqual([]);
  });

  it('omits verification when no verify command is configured', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    mockCommandResult(0);

    await executeRun(api as never, config, run);

    expect(runCommand).toHaveBeenCalledOnce();
    const finishArg = api.finishRun.mock.calls[0]?.[1];
    expect(finishArg.status).toBe('succeeded');
    expect(finishArg.verification).toBeUndefined();
  });

  it('omits head when the agent produced no code', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    mockCommandResult(0);
    commitAndPushBranch.mockResolvedValue(null);

    await executeRun(api as never, config, run);

    const finishArg = api.finishRun.mock.calls[0]?.[1];
    expect(finishArg.status).toBe('succeeded');
    expect(finishArg.head).toBeUndefined();
  });

  it('fails the run when push fails', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    mockCommandResult(0);
    commitAndPushBranch.mockRejectedValue(new Error('push rejected'));

    await executeRun(api as never, config, run);

    expect(api.finishRun).toHaveBeenCalledWith(run.id, expect.objectContaining({
      status: 'failed',
      error: expect.stringContaining('commit/push failed'),
    }));
    expect(api.releaseProjectTask).toHaveBeenCalledWith('project-1', 'SOFT-1', 'runner-1');
  });

  it('does not commit or push on a failed run', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    mockCommandResult(2);

    await executeRun(api as never, config, run);

    expect(commitAndPushBranch).not.toHaveBeenCalled();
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
    mockCommandResult(0);

    await executeRun(api as never, config, run);

    const contextWrite = writeFileSync.mock.calls.find(([file]) =>
      String(file).endsWith('/.agentboard/context.md')
    );
    expect(contextWrite?.[1]).toContain('## Evidence index');
    expect(contextWrite?.[1]).toContain('SOFT-2: Prior task [task] source=similar_tasks');
    expect(contextWrite?.[1]).not.toContain('Prior implementation notes');
    const evidenceWrite = writeFileSync.mock.calls.find(([file]) =>
      String(file).endsWith('/.agentboard/context/evidence/SOFT-2-Prior-task.md')
    );
    expect(evidenceWrite?.[1]).toContain('Prior implementation notes');
    expect(api.recordRunDeliveredContext).toHaveBeenCalledWith(run.id, {
      worker: 'runner-1',
      renderedContext: contextWrite?.[1],
      files: expect.arrayContaining([
        expect.objectContaining({
          path: '.agentboard/context/evidence/SOFT-2-Prior-task.md',
          content: expect.stringContaining('Prior implementation notes'),
        }),
        expect.objectContaining({
          path: '.agentboard/context/manifest.json',
          content: expect.stringContaining('"kind": "evidence"'),
        }),
      ]),
    });
  });

  it('renders direct profile prompt and clarification protocol early for clarify-capable profiles', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    api.getWorkItem.mockResolvedValueOnce({
      run: { ...run, workflow: 'clarify' },
      task: { key: 'SOFT-1', projectId: 'project-1', title: 'Task title', description: 'Task description' },
      workflowConfig: {},
      agentProfileSnapshot: {
        key: 'technical-clarifier',
        capability: 'clarify',
        capabilities: ['clarify'],
        promptTemplate: 'Clarify technical decisions. Attach tech-spec.md, acceptance.json, and technical-scope.json when clear.',
      },
      contextDocs: [{ name: 'product.md', content: 'Product context' }],
      contextEvidence: [],
      comments: [],
      conversation: [],
      previousRuns: [],
    });
    mockCommandResult(0);

    await executeRun(api as never, config, { ...run, workflow: 'clarify' });

    const contextWrite = writeFileSync.mock.calls.find(([file]) =>
      String(file).endsWith('/.agentboard/context.md')
    );
    const contextMd = String(contextWrite?.[1]);
    expect(contextMd).toContain('## Direct instructions');
    expect(contextMd).toContain('Clarify technical decisions. Attach tech-spec.md, acceptance.json, and technical-scope.json when clear.');
    expect(contextMd).toContain('## Clarification protocol');
    expect(contextMd).toContain('Clarification question generation:');
    expect(contextMd).toContain('Before asking humans anything, inspect the task title, description, conversation, context docs, context evidence, repository code/context');
    expect(contextMd).toContain('Treat inferred answers as answered; do not ask humans to restate them.');
    expect(contextMd).toContain('Ask only for decisions that are still blocking after that analysis, one question at a time.');
    expect(contextMd).toContain('Separate user intent from AgentBoard workflow mechanics.');
    expect(contextMd).toContain('Each generated question must state why the answer cannot be inferred from the available documentation/code/context');
    expect(contextMd).toContain('write the human-facing question to `.agentboard/waiting-on-human`');
    expect(contextMd).toContain('write `.agentboard/artifacts/clarification-question-analysis.md`');
    expect(contextMd).toContain('checked documentation/code/context, known facts, inferred answers, inferred intent, rejected interpretations, missing blocking decisions');
    expect(contextMd).toContain('Do not describe "creating the artifact" or "validating the workflow" as the business outcome');
    expect(contextMd).not.toContain('Product context');
    expect(contextMd.indexOf('## Direct instructions')).toBeGreaterThan(-1);
    expect(contextMd.indexOf('## Clarification protocol')).toBeGreaterThan(contextMd.indexOf('## Direct instructions'));
    expect(contextMd.indexOf('## Output contract')).toBeGreaterThan(contextMd.indexOf('## Clarification protocol'));
    const docWrite = writeFileSync.mock.calls.find(([file]) =>
      String(file).endsWith('/.agentboard/context/docs/product.md')
    );
    expect(docWrite?.[1]).toBe('Product context');
  });

  it('fails before invoking the agent when delivered context audit cannot be recorded', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    api.recordRunDeliveredContext.mockRejectedValueOnce(new Error('audit unavailable'));

    await executeRun(api as never, config, run);

    expect(runCommand).not.toHaveBeenCalled();
    expect(api.finishRun).toHaveBeenCalledWith(run.id, {
      worker: 'runner-1',
      status: 'failed',
      error: 'context preparation failed: audit unavailable',
    });
    expect(removeWorktree).toHaveBeenCalledWith({
      repoPath: '/repo',
      worktreeDir: '/tmp/wt/SOFT-1-550e8400',
    });
    expect(api.releaseProjectTask).toHaveBeenCalledWith('project-1', 'SOFT-1', 'runner-1');
  });

  it('renders runner-local multi-repo context into context.md and run metadata', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    const multiRepoConfig = {
      ...config,
      repos: [
        { key: 'api', path: '/repos/api', worktrees: '/tmp/wt/api', workflows: [], git: config.git },
        { key: 'web', path: '/repos/web', worktrees: '/tmp/wt/web', workflows: [], git: config.git },
      ],
      defaultRepo: 'api',
      repo: '/repos/api',
      worktrees: '/tmp/wt/api',
      workflows: {
        implement: { command: 'echo hi', repo: 'api' },
      },
    };
    api.getWorkItem.mockResolvedValueOnce({
      run,
      task: { key: 'SOFT-1', projectId: 'project-1', title: 'Task title', description: 'Task description' },
      workflowConfig: { repo_context: true },
      agentProfileSnapshot: {},
      contextDocs: [],
      contextEvidence: [],
      comments: [],
      conversation: [],
      previousRuns: [],
    });
    existsSync.mockImplementation((path: string) =>
      path === '/repos/api/package.json' ||
      path === '/repos/web/README.md' ||
      path === '/repos/api/src'
    );
    readFileSync.mockImplementation((path: string) => {
      if (path === '/repos/api/package.json') return '{"name":"api"}';
      if (path === '/repos/web/README.md') return '# Web';
      throw new Error('ENOENT');
    });
    readdirSync.mockImplementation((path: string) => {
      if (path === '/repos/api/src') {
        return [{ name: 'server.ts', isDirectory: () => false }];
      }
      return [];
    });
    mockCommandResult(0);

    await executeRun(api as never, multiRepoConfig, run);

    const contextWrite = writeFileSync.mock.calls.find(([file]) =>
      String(file).endsWith('/.agentboard/context.md')
    );
    const contextMd = String(contextWrite?.[1]);
    expect(contextMd).toContain('## Repo context index');
    expect(contextMd).toContain('api: hash=');
    expect(contextMd).toContain('file=.agentboard/context/repo/api.md');
    expect(contextMd).toContain('web: hash=');
    expect(contextMd).toContain('file=.agentboard/context/repo/web.md');
    expect(contextMd).not.toContain('src/server.ts');
    expect(contextMd).not.toContain('{"name":"api"}');
    expect(contextMd).not.toContain('# Web');
    const apiRepoWrite = writeFileSync.mock.calls.find(([file]) =>
      String(file).endsWith('/.agentboard/context/repo/api.md')
    );
    expect(apiRepoWrite?.[1]).toContain('### api');
    expect(apiRepoWrite?.[1]).toContain('src/server.ts');
    expect(apiRepoWrite?.[1]).toContain('{"name":"api"}');
    const webRepoWrite = writeFileSync.mock.calls.find(([file]) =>
      String(file).endsWith('/.agentboard/context/repo/web.md')
    );
    expect(webRepoWrite?.[1]).toContain('### web');
    expect(webRepoWrite?.[1]).toContain('# Web');

    const runMetadataWrite = writeFileSync.mock.calls.find(([file]) =>
      String(file).endsWith('/.agentboard/run.json')
    );
    const runMetadata = JSON.parse(String(runMetadataWrite?.[1]));
    expect(runMetadata).toMatchObject({
      repoContext: {
        hash: expect.any(String),
        repos: [
          expect.objectContaining({ repo: 'api', hash: expect.any(String) }),
          expect.objectContaining({ repo: 'web', hash: expect.any(String) }),
        ],
      },
      repoContextHash: expect.any(String),
    });
    expect(runMetadata.repoContextHash).toBe(runMetadata.repoContext.hash);

    const finishArg = api.finishRun.mock.calls[0]?.[1];
    expect(finishArg.output).toMatchObject({
      repo_context: {
        hash: runMetadata.repoContextHash,
      },
      repo_context_hash: runMetadata.repoContextHash,
    });
  });

  it('writes stable context before volatile run metadata and mirrors metadata to run.json', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    api.getWorkItem.mockResolvedValueOnce({
      run,
      task: { key: 'SOFT-1', projectId: 'project-1', title: 'Task title', description: 'Task description' },
      workflowConfig: { resume_from: 'previous-run' },
      agentProfileSnapshot: {
        key: 'codex-cli',
        executorKey: 'codex-cli',
        promptTemplate: 'Use the AgentBoard context file as the source of truth, make the requested code change in the worktree, write artifacts under .agentboard/artifacts, and leave verification to the runner.',
      },
      contextDocs: [{
        name: 'product.md',
        content: 'Stable product context',
      }],
      contextEvidence: [{
        sourceKey: 'decisions',
        provider: 'agentboard-context',
        kind: 'decision',
        title: 'ADR-1',
        content: 'Stable decision evidence',
      }],
      comments: [{
        createdAt: '2026-06-29T10:00:00.000Z',
        author: 'user',
        body: 'New resume comment',
      }],
      conversation: [],
      previousRuns: [{
        createdAt: '2026-06-29T09:00:00.000Z',
        workflow: 'clarify',
        status: 'waiting_on_human',
        worker: 'runner-1',
      }],
    });
    mockCommandResult(0);

    await executeRun(api as never, config, run);

    const contextWrite = writeFileSync.mock.calls.find(([file]) =>
      String(file).endsWith('/.agentboard/context.md')
    );
    const contextMd = String(contextWrite?.[1]);
    const directInstructionsIndex = contextMd.indexOf('## Direct instructions');
    const directPromptIndex = contextMd.indexOf('Use the AgentBoard context file as the source of truth');
    const consultableFilesIndex = contextMd.indexOf('## Consultable files');
    const docPointerIndex = contextMd.indexOf('.agentboard/context/docs/product.md');
    const docContentIndex = contextMd.indexOf('Stable product context');
    const evidenceIndex = contextMd.indexOf('## Evidence index');
    const evidencePointerIndex = contextMd.indexOf('.agentboard/context/evidence/ADR-1.md', evidenceIndex);
    const evidenceContentIndex = contextMd.indexOf('Stable decision evidence');
    const conversationIndex = contextMd.indexOf('## Conversation summary');
    const previousRunsIndex = contextMd.indexOf('## Previous runs summary');
    const metadataIndex = contextMd.indexOf('## Run metadata pointers');
    const runIdIndex = contextMd.indexOf(`- Run ID: ${run.id}`);
    const workflowConfigIndex = contextMd.indexOf('Workflow config and agent profile snapshot live in .agentboard/run.json');

    expect(directInstructionsIndex).toBeGreaterThan(-1);
    expect(directPromptIndex).toBeGreaterThan(directInstructionsIndex);
    expect(consultableFilesIndex).toBeGreaterThan(-1);
    expect(consultableFilesIndex).toBeGreaterThan(directPromptIndex);
    expect(docPointerIndex).toBeGreaterThan(consultableFilesIndex);
    expect(docContentIndex).toBe(-1);
    expect(evidenceIndex).toBeGreaterThan(docPointerIndex);
    expect(evidencePointerIndex).toBeGreaterThan(evidenceIndex);
    expect(evidenceContentIndex).toBe(-1);
    expect(conversationIndex).toBeGreaterThan(evidenceIndex);
    expect(previousRunsIndex).toBeGreaterThan(conversationIndex);
    expect(metadataIndex).toBeGreaterThan(previousRunsIndex);
    expect(runIdIndex).toBeGreaterThan(metadataIndex);
    expect(workflowConfigIndex).toBeGreaterThan(metadataIndex);
    expect(contextMd).not.toContain('## Clarification protocol');
    expect(contextMd.indexOf('- Run ID:')).toBeGreaterThan(evidenceIndex);
    expect(contextMd.indexOf('Workflow config and agent profile snapshot')).toBeGreaterThan(evidenceIndex);

    const docWrite = writeFileSync.mock.calls.find(([file]) =>
      String(file).endsWith('/.agentboard/context/docs/product.md')
    );
    expect(docWrite?.[1]).toBe('Stable product context');
    const evidenceWrite = writeFileSync.mock.calls.find(([file]) =>
      String(file).endsWith('/.agentboard/context/evidence/ADR-1.md')
    );
    expect(evidenceWrite?.[1]).toContain('Stable decision evidence');

    const runMetadataWrite = writeFileSync.mock.calls.find(([file]) =>
      String(file).endsWith('/.agentboard/run.json')
    );
    expect(runMetadataWrite?.[2]).toBe('utf8');
    expect(JSON.parse(String(runMetadataWrite?.[1]))).toEqual({
      runId: run.id,
      workflow: 'implement',
      repository: {
        key: 'default',
        reason: 'default',
      },
      workflowConfig: { resume_from: 'previous-run' },
      agentProfile: {
        key: 'codex-cli',
        executorKey: 'codex-cli',
        promptTemplate: 'Use the AgentBoard context file as the source of truth, make the requested code change in the worktree, write artifacts under .agentboard/artifacts, and leave verification to the runner.',
      },
    });
  });

  it('removes worktree after reporting waiting_on_human', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    mockCommandResult(1);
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

  it('removes worktree after a failed run', async () => {
    const { executeRun } = await loadExecuteRun();
    const api = makeApi();
    mockCommandResult(2);

    await executeRun(api as never, config, run);

    expect(api.finishRun).toHaveBeenCalledWith(run.id, expect.objectContaining({
      worker: 'runner-1',
      status: 'failed',
    }));
    expect(removeWorktree).toHaveBeenCalledOnce();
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
    mockCommandResult(0);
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
