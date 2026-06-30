import { describe, expect, it, vi } from 'vitest';

import type { RunnerConfig } from './config.js';
import { pollRunnerOnce, type RunnerLoopState } from './loop.js';

describe('pollRunnerOnce', () => {
  it('starts matching pending runs and does not auto-claim when capacity is full', async () => {
    const api = makeApi({
      listPendingRuns: vi.fn(async () => [
        {
          id: 'run-1',
          taskId: 'task-1',
          task: { key: 'SOFT-1', projectId: 'project-1' },
          workflow: 'implement',
          workflowConfig: {},
          agentProfileSnapshot: {},
          status: 'pending',
        },
      ]),
      startRun: vi.fn(async () => ({ started: true })),
      claimProjectTask: vi.fn(async () => undefined),
    });
    let releaseRun!: () => void;
    const runExecutor = vi.fn(async () => new Promise<void>((resolve) => {
      releaseRun = resolve;
    }));
    const state = runnerState();

    await pollRunnerOnce(api as never, runnerConfig(), state, runExecutor);

    expect(api.startRun).toHaveBeenCalledWith('run-1', 'runner-1');
    expect(api.claimProjectTask).toHaveBeenCalledWith('project-1', 'SOFT-1', 'runner-1', 7200, 'daemon');
    expect(api.claimNextProjectTask).not.toHaveBeenCalled();
    expect(api.createProjectTaskRun).not.toHaveBeenCalled();
    expect(runExecutor).toHaveBeenCalledTimes(1);
    expect(state.running).toBe(1);

    releaseRun();
    await Promise.resolve();
  });

  it('auto-claims when no pending run is appropriate for this runner', async () => {
    const api = makeApi({
      listPendingRuns: vi.fn(async () => [
        {
          id: 'run-ignored',
          taskId: 'task-ignored',
          task: { key: 'SOFT-99', projectId: 'project-1' },
          workflow: 'clarify',
          workflowConfig: {},
          agentProfileSnapshot: {},
          status: 'pending',
        },
      ]),
      claimNextProjectTask: vi.fn(async () => ({
        id: 'task-2',
        key: 'SOFT-2',
        projectId: 'project-1',
        title: 'Auto task',
        description: '',
        metadata: {},
      })),
    });

    await pollRunnerOnce(api as never, runnerConfig(), runnerState(), vi.fn(async () => undefined));

    expect(api.startRun).not.toHaveBeenCalled();
    expect(api.claimNextProjectTask).toHaveBeenCalledWith('tickets', {
      state: 'ready-to-develop',
      worker: 'runner-1',
      ttlSeconds: 7200,
      source: 'daemon',
      metadataFilter: { automation: { autoImplement: true } },
    });
    expect(api.createProjectTaskRun).toHaveBeenCalledWith('project-1', 'SOFT-2', {
      workflow: 'implement',
      agentProfile: 'codex-cli',
    });
  });

  it('fails missing-project pending runs before attempting another auto-claim', async () => {
    const api = makeApi({
      listPendingRuns: vi.fn(async () => [
        {
          id: 'run-1',
          taskId: 'task-1',
          task: { key: 'SOFT-1' } as never,
          workflow: 'implement',
          workflowConfig: {},
          agentProfileSnapshot: {},
          status: 'pending',
        },
      ]),
      startRun: vi.fn(async () => ({ started: true })),
      claimNextProjectTask: vi.fn(async () => null),
    });

    await pollRunnerOnce(api as never, runnerConfig(), runnerState(), vi.fn(async () => undefined));

    expect(api.finishRun).toHaveBeenCalledWith('run-1', expect.objectContaining({
      worker: 'runner-1',
      status: 'failed',
      error: 'run task is missing projectId',
    }));
    expect(api.claimNextProjectTask).toHaveBeenCalledTimes(1);
  });
});

function runnerConfig(): RunnerConfig {
  return {
    url: 'http://localhost:4000',
    token: 'token',
    worker: 'runner-1',
    project: 'tickets',
    repo: '/repo',
    repos: [],
    defaultRepo: 'default',
    worktrees: '/worktrees',
    poll_interval_seconds: 5,
    max_parallel: 1,
    timeoutSeconds: 3600,
    graceSeconds: 10,
    maxOutputBytes: 5_000_000,
    workflows: {
      implement: { command: 'echo implement', mutationPolicy: 'code' },
    },
    autoClaim: {
      enabled: true,
      project: 'tickets',
      state: 'ready-to-develop',
      workflow: 'implement',
      requireAutoImplement: true,
      agentProfile: 'codex-cli',
    },
    git: {
      remote: 'origin',
      branchTemplate: 'agentboard/{taskKey}-{runId}',
      commitMessageTemplate: '{taskKey}: {taskTitle}',
      pushOnSuccess: true,
    },
  };
}

function runnerState(): RunnerLoopState {
  return {
    running: 0,
    stopping: false,
    activeRuns: new Map(),
  };
}

function makeApi(overrides: Record<string, unknown> = {}) {
  return {
    listPendingRuns: vi.fn(async () => []),
    startRun: vi.fn(async () => ({ started: false })),
    claimProjectTask: vi.fn(async () => undefined),
    finishRun: vi.fn(async () => undefined),
    claimNextProjectTask: vi.fn(async () => null),
    request: vi.fn(async () => ({ status: 204, body: null })),
    createProjectTaskRun: vi.fn(async () => ({ id: 'run-new' })),
    releaseProjectTask: vi.fn(async () => undefined),
    ...overrides,
  };
}
