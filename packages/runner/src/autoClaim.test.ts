import { describe, expect, it, vi } from 'vitest';

import { maybeAutoClaimTask } from './autoClaim.js';
import type { RunnerConfig } from './config.js';

describe('maybeAutoClaimTask', () => {
  it('claims opted-in ready work with metadata_filter and creates a pending implementation run', async () => {
    const api = {
      claimNextProjectTask: vi.fn(async () => claimedTask()),
      createProjectTaskRun: vi.fn(async () => ({
        id: 'run-1',
      })),
      releaseProjectTask: vi.fn(),
    };

    const claimed = await maybeAutoClaimTask(api as never, runnerConfig());

    expect(claimed?.key).toBe('SOFT-1');
    expect(api.claimNextProjectTask).toHaveBeenCalledWith('tickets', {
      state: 'ready-to-develop',
      worker: 'runner-1',
      ttlSeconds: 7200,
      source: 'daemon',
      metadataFilter: {
        automation: {
          autoImplement: true,
        },
      },
    });
    expect(api.createProjectTaskRun).toHaveBeenCalledWith('project-1', 'SOFT-1', {
      workflow: 'implement',
      agentProfile: 'codex-cli',
    });
  });

  it('releases the claim when pending-run creation fails', async () => {
    const api = {
      claimNextProjectTask: vi.fn(async () => claimedTask()),
      createProjectTaskRun: vi.fn(async () => {
        throw new Error('HTTP 409');
      }),
      releaseProjectTask: vi.fn(async () => undefined),
    };

    await expect(maybeAutoClaimTask(api as never, runnerConfig())).rejects.toThrow('HTTP 409');

    expect(api.releaseProjectTask).toHaveBeenCalledWith('project-1', 'SOFT-1', 'runner-1');
  });

  it('does not create a run when no opted-in task is claimed', async () => {
    const api = {
      claimNextProjectTask: vi.fn(async () => null),
      createProjectTaskRun: vi.fn(),
      releaseProjectTask: vi.fn(),
    };

    await expect(maybeAutoClaimTask(api as never, runnerConfig())).resolves.toBeNull();

    expect(api.createProjectTaskRun).not.toHaveBeenCalled();
    expect(api.releaseProjectTask).not.toHaveBeenCalled();
  });
});

function claimedTask() {
  return {
    id: 'task-1',
    key: 'SOFT-1',
    projectId: 'project-1',
    title: 'Implement',
    description: '',
    metadata: {},
  };
}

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
