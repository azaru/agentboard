import { describe, expect, it } from 'vitest';
import { planGitHubPullRequest, parseRepositoryFromRemote } from './planners.js';

describe('parseRepositoryFromRemote', () => {
  it('parses https and ssh remotes, with or without .git', () => {
    expect(parseRepositoryFromRemote('https://github.com/acme/api.git')).toBe('acme/api');
    expect(parseRepositoryFromRemote('https://github.com/acme/api')).toBe('acme/api');
    expect(parseRepositoryFromRemote('git@github.com:acme/api.git')).toBe('acme/api');
    expect(parseRepositoryFromRemote(undefined)).toBeNull();
    expect(parseRepositoryFromRemote('not-a-remote')).toBeNull();
  });
});

describe('planGitHubPullRequest', () => {
  const task = { taskId: 't1', taskKey: 'SOFT-12', taskTitle: 'Add login', projectId: 'p1' };
  const head = { branch: 'agentboard/SOFT-12-550e8400', sha: 'abc1234', remoteUrl: 'https://github.com/acme/api.git' };

  it('plans a PR when the integration repository matches the pushed remote', () => {
    const plan = planGitHubPullRequest({
      task,
      integration: { id: 'i1', config: { repository: 'acme/api', defaultBranch: 'develop' } },
      head,
    });

    expect(plan).toMatchObject({
      repository: 'acme/api',
      baseBranch: 'develop',
      headBranch: 'agentboard/SOFT-12-550e8400',
      title: 'SOFT-12: Add login',
    });
  });

  it('prefers the runner-reported base branch over integration config', () => {
    const plan = planGitHubPullRequest({
      task,
      integration: { id: 'i1', config: { repository: 'acme/api', defaultBranch: 'develop' } },
      head: { ...head, baseBranch: 'release/2026-06' },
    });

    expect(plan?.baseBranch).toBe('release/2026-06');
  });

  it('returns null when no configured repository matches the remote', () => {
    expect(planGitHubPullRequest({
      task,
      integration: { id: 'i1', config: { repository: 'acme/other' } },
      head,
    })).toBeNull();
  });

  it('defaults base branch to main when none is configured', () => {
    const plan = planGitHubPullRequest({
      task,
      integration: { id: 'i1', config: { repository: 'acme/api' } },
      head,
    });

    expect(plan?.baseBranch).toBe('main');
  });
});
