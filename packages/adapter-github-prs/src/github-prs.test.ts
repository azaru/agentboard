import { describe, expect, it, vi } from 'vitest';
import type { WebhookRuntime } from '@agentboard/core';
import {
  computeSignature,
  githubPrsAdapter,
  normalizeGitHubCommentEvent,
  normalizeGitHubPullRequestEvent,
  parseAgentBranch,
  parseRepositoryFromRemote,
  planGitHubPullRequest,
  taskKeyFromAgentBranch,
} from './index.js';

describe('github prs webhook capability', () => {
  it('exposes a server-registered webhook handler contract', () => {
    expect(githubPrsAdapter.capabilities.webhooks).toMatchObject({
      method: 'POST',
      path: '/v1/webhooks/github/prs',
    });
    expect(githubPrsAdapter.capabilities.webhooks?.handle).toBeTypeOf('function');
  });

  it('blocks agent branch state moves when latest verification is not green', async () => {
    const payload = agentPullRequestPayload();
    const runtime = fakeWebhookRuntime({
      verificationGate: vi.fn().mockResolvedValue({
        task: { id: 'task-1', key: 'SOFT-1', state: 'in-progress' },
        passed: false,
        reason: 'missing_verification',
        lastEventType: null,
      }),
    });

    const response = await githubPrsAdapter.capabilities.webhooks!.handle({
      request: signedRequest(payload, 'delivery-blocked'),
      runtime,
    });

    expect(response.body).toMatchObject({
      ok: true,
      action: 'verify_blocked',
      key: 'SOFT-1',
      state: 'in-progress',
      reason: 'missing_verification',
    });
    expect(runtime.workItems.moveByKey).not.toHaveBeenCalled();
    expect(runtime.workItems.recordEvent).toHaveBeenCalledWith(expect.objectContaining({
      type: 'workflow.verify_blocked',
      taskId: 'task-1',
      payload: expect.objectContaining({
        agentBranch: 'agentboard/SOFT-1-1234abcd',
        runIdPrefix: '1234abcd',
        reason: 'missing_verification',
      }),
    }));
  });

  it('moves agent branch tasks when latest verification is green', async () => {
    const payload = agentPullRequestPayload();
    const runtime = fakeWebhookRuntime({
      verificationGate: vi.fn().mockResolvedValue({
        task: { id: 'task-1', key: 'SOFT-1', state: 'in-progress' },
        passed: true,
        reason: null,
        lastEventType: 'workflow.verify_passed',
      }),
      moveByKey: vi.fn().mockResolvedValue({
        task: { id: 'task-1', key: 'SOFT-1', state: 'review' },
        action: 'moved',
      }),
    });

    const response = await githubPrsAdapter.capabilities.webhooks!.handle({
      request: signedRequest(payload, 'delivery-passed'),
      runtime,
    });

    expect(response.body).toMatchObject({
      ok: true,
      action: 'task_moved',
      key: 'SOFT-1',
      state: 'review',
    });
    expect(runtime.workItems.verificationGate).toHaveBeenCalledWith({
      scope: { projectId: 'project-1', projectSlug: 'project-one', initialState: 'backlog' },
      taskKey: 'SOFT-1',
      runIdPrefix: '1234abcd',
    });
    expect(runtime.workItems.moveByKey).toHaveBeenCalledWith({
      scope: { projectId: 'project-1', projectSlug: 'project-one', initialState: 'backlog' },
      taskKey: 'SOFT-1',
      to: 'review',
      actor: 'github-prs-adapter',
    });
  });
});

function agentPullRequestPayload() {
  return {
    action: 'opened',
    repository: { full_name: 'acme/app' },
    pull_request: {
      number: 42,
      title: 'Implement feature',
      body: 'PR body',
      html_url: 'https://github.com/acme/app/pull/42',
      head: { ref: 'agentboard/SOFT-1-1234abcd' },
    },
  };
}

function signedRequest(body: unknown, deliveryId: string) {
  return {
    body,
    headers: {
      'x-github-delivery': deliveryId,
      'x-github-event': 'pull_request',
      'x-hub-signature-256': computeSignature('webhook-secret', JSON.stringify(body)),
    },
    query: {},
  };
}

function fakeWebhookRuntime(overrides: {
  verificationGate?: ReturnType<typeof vi.fn>;
  moveByKey?: ReturnType<typeof vi.fn>;
} = {}) {
  const runtime = {
    transaction: vi.fn(async (operation: (txRuntime: unknown) => Promise<unknown>) => operation(runtime)),
    credentials: {
      get: vi.fn().mockResolvedValue({ webhookSecret: 'webhook-secret' }),
    },
    deliveries: {
      record: vi.fn().mockResolvedValue(true),
    },
    integrations: {
      listEnabledByProvider: vi.fn().mockResolvedValue([{
        id: 'github-integration',
        config: {
          repository: 'acme/app',
          stateMap: { opened: 'review' },
        },
        project: {
          id: 'project-1',
          slug: 'project-one',
          config: { initialState: 'backlog' },
        },
      }]),
    },
    workItems: {
      upsert: vi.fn(),
      move: vi.fn(),
      moveByKey: overrides.moveByKey ?? vi.fn(),
      verificationGate: overrides.verificationGate ?? vi.fn(),
      alignState: vi.fn(),
      restore: vi.fn(),
      delete: vi.fn(),
      list: vi.fn(),
      recordEvent: vi.fn(),
    },
    comments: {
      addExternal: vi.fn(),
    },
    jiraBoardMappings: {
      resolveProjectMappings: vi.fn(),
    },
  };
  return runtime as unknown as WebhookRuntime & typeof runtime;
}

describe('computeSignature', () => {
  it('creates GitHub sha256 webhook signatures', () => {
    expect(computeSignature('secret', '{"ok":true}')).toMatch(/^sha256=[a-f0-9]{64}$/);
  });
});

describe('github prs comment mirror capability', () => {
  it('selects integration by repository without DB access', () => {
    const task = {
      externalProvider: 'github_prs',
      externalId: 'acme/app#42',
    } as never;
    const integration = {
      id: 'github-app',
      config: { repository: 'acme/app' },
      project: { id: 'project-1' },
    };
    const other = {
      id: 'github-other',
      config: { repository: 'acme/other' },
      project: { id: 'project-1' },
    };

    expect(githubPrsAdapter.capabilities.comments?.selectIntegration?.({
      task,
      integrations: [other, integration] as never,
    })?.id).toBe('github-app');
  });
});

describe('parseRepositoryFromRemote', () => {
  it('parses https and ssh remotes, with or without .git', () => {
    expect(parseRepositoryFromRemote('https://github.com/acme/api.git')).toBe('acme/api');
    expect(parseRepositoryFromRemote('https://github.com/acme/api')).toBe('acme/api');
    expect(parseRepositoryFromRemote('git@github.com:acme/api.git')).toBe('acme/api');
    expect(parseRepositoryFromRemote(undefined)).toBeNull();
    expect(parseRepositoryFromRemote('not-a-remote')).toBeNull();
  });
});

describe('taskKeyFromAgentBranch', () => {
  it('extracts the task key from an agentboard branch', () => {
    expect(taskKeyFromAgentBranch('agentboard/SOFT-12-550e8400')).toBe('SOFT-12');
    expect(taskKeyFromAgentBranch('agentboard/1-550e8400')).toBe('1');
    expect(taskKeyFromAgentBranch('feature/login')).toBeNull();
    expect(taskKeyFromAgentBranch(undefined)).toBeNull();
  });

  it('extracts task key and run id prefix from an agentboard branch', () => {
    expect(parseAgentBranch('agentboard/SOFT-12-550e8400')).toEqual({
      taskKey: 'SOFT-12',
      runIdPrefix: '550e8400',
    });
  });
});

describe('github prs normalizers', () => {
  it('normalizes mapped pull request statuses and agent branches', () => {
    expect(normalizeGitHubPullRequestEvent({
      action: 'closed',
      pull_request: {
        number: 42,
        title: 'Implement feature',
        body: 'PR body',
        html_url: 'https://github.com/acme/app/pull/42',
        merged: true,
        head: { ref: 'agentboard/SOFT-12-550e8400' },
      },
    }, 'acme/app', 'pull_request', { merged: 'done' })).toEqual({
      kind: 'mapped',
      webhookEvent: 'pull_request',
      action: 'closed',
      number: 42,
      status: 'merged',
      logicalState: 'done',
      externalId: 'acme/app#42',
      title: 'PR #42: Implement feature',
      description: 'PR body\n\nhttps://github.com/acme/app/pull/42',
      url: 'https://github.com/acme/app/pull/42',
      agentBranch: { taskKey: 'SOFT-12', runIdPrefix: '550e8400' },
      agentBranchRef: 'agentboard/SOFT-12-550e8400',
    });
  });

  it('normalizes unsupported and unmapped pull request events', () => {
    expect(normalizeGitHubPullRequestEvent({
      action: 'synchronize',
      pull_request: { number: 42 },
    }, 'acme/app', 'pull_request', {})).toMatchObject({
      kind: 'unsupported',
      action: 'synchronize',
    });

    expect(normalizeGitHubPullRequestEvent({
      action: 'opened',
      pull_request: { number: 43, title: 'New PR' },
    }, 'acme/app', 'pull_request', {})).toMatchObject({
      kind: 'unmapped',
      status: 'opened',
      externalId: 'acme/app#43',
      title: 'PR #43: New PR',
    });
  });

  it('normalizes comments on pull requests', () => {
    expect(normalizeGitHubCommentEvent({
      action: 'created',
      issue: { number: 42, pull_request: {} },
      comment: { id: 99, body: 'Looks good', user: { login: 'reviewer' } },
    }, 'acme/app', 'issue_comment')).toEqual({
      kind: 'comment',
      externalId: 'acme/app#42',
      author: 'reviewer',
      body: 'Looks good',
      externalCommentId: '99',
    });

    expect(normalizeGitHubCommentEvent({
      action: 'created',
      issue: { number: 42, pull_request: {} },
      comment: { body: '[agentboard] mirrored' },
    }, 'acme/app', 'issue_comment')).toEqual({
      kind: 'echo',
      reason: 'echo_marker',
    });

    expect(normalizeGitHubCommentEvent({
      action: 'created',
      issue: { pull_request: {} },
      comment: { body: 'Missing number' },
    }, 'acme/app', 'issue_comment')).toEqual({
      kind: 'ignored',
      reason: 'no_pr_number',
    });
  });
});

describe('planGitHubPullRequest', () => {
  const task = { taskId: 't1', taskKey: 'SOFT-12', taskTitle: 'Add login', projectId: 'p1' };
  const head = { branch: 'agentboard/SOFT-12-550e8400', sha: 'abc1234', remoteUrl: 'https://github.com/acme/api.git' };

  it('plans a PR when the integration repository matches the pushed remote', () => {
    const plan = planGitHubPullRequest({
      task,
      integration: { id: 'i1', config: { repositories: [{ repository: 'acme/api', defaultBranch: 'develop' }] } },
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
      integration: { id: 'i1', config: { repositories: [{ repository: 'acme/api', defaultBranch: 'develop' }] } },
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

  it('omits context rationale by default', () => {
    const plan = planGitHubPullRequest({
      task,
      integration: { id: 'i1', config: { repository: 'acme/api' } },
      head,
      evidence: [evidence()],
    });

    expect(plan?.body).not.toContain('Context and rationale');
  });

  it('renders links-only rationale without evidence content', () => {
    const plan = planGitHubPullRequest({
      task,
      integration: { id: 'i1', config: { repository: 'acme/api', rationaleLevel: 'links-only' } },
      head,
      evidence: [evidence({ url: 'https://docs.local/private', content: 'sensitive full content' })],
    });

    expect(plan?.body).toContain('## Context and rationale');
    expect(plan?.body).toContain('[ADR-1](https://docs.local/private)');
    expect(plan?.body).not.toContain('sensitive full content');
  });

  it('renders truncated summary rationale when enabled', () => {
    const plan = planGitHubPullRequest({
      task,
      integration: { id: 'i1', config: { repository: 'acme/api', rationaleLevel: 'summary' } },
      head,
      evidence: [evidence({ content: 'x'.repeat(400) })],
    });

    expect(plan?.body).toContain('## Context and rationale');
    expect(plan?.body).toContain(`${'x'.repeat(240)}...`);
    expect(plan?.body).not.toContain('x'.repeat(300));
  });
});

function evidence(overrides: Partial<import('@agentboard/core').ContextEvidence> = {}): import('@agentboard/core').ContextEvidence {
  return {
    sourceKey: 'project.decisions',
    provider: 'agentboard-context',
    kind: 'decision',
    id: 'adr-1',
    title: 'ADR-1',
    content: 'Use existing auth pattern.',
    score: 0.9,
    ...overrides,
  };
}
