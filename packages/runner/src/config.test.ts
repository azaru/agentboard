import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  LEASE_TTL_SECONDS,
  resolveRepoForWorkflow,
  resolveWorkflowExecution,
  selectRunnerRepo,
  validate,
} from './config.js';

describe('validate()', () => {
  const validInput = {
    url: 'http://localhost:4000',
    token: 'ab_abc123',
    worker: 'runner-1',
    repo: '/path/to/repo',
    worktrees: '/tmp/worktrees',
    workflows: {
      'implement-ticket': { command: 'echo hello' },
    },
  };

  beforeEach(() => {
    delete process.env.AGENTBOARD_TOKEN;
    delete process.env.AGENTBOARD_PROJECT;
  });

  afterEach(() => {
    delete process.env.AGENTBOARD_TOKEN;
    delete process.env.AGENTBOARD_PROJECT;
  });

  it('accepts a valid config', () => {
    const cfg = validate(validInput);
    expect(cfg.url).toBe('http://localhost:4000');
    expect(cfg.token).toBe('ab_abc123');
    expect(cfg.worker).toBe('runner-1');
    expect(cfg.poll_interval_seconds).toBe(5);
    expect(cfg.max_parallel).toBe(1);
    expect(cfg.workflows['implement-ticket'].command).toBe('echo hello');
  });

  it('applies defaults for poll_interval_seconds and max_parallel', () => {
    const cfg = validate(validInput);
    expect(cfg.poll_interval_seconds).toBe(5);
    expect(cfg.max_parallel).toBe(1);
    expect(cfg.timeoutSeconds).toBe(3600);
    expect(cfg.graceSeconds).toBe(10);
    expect(cfg.maxOutputBytes).toBe(5_000_000);
  });

  it('accepts a per-workflow timeoutSeconds override', () => {
    const cfg = validate({
      ...validInput,
      workflows: {
        'implement-ticket': { command: 'echo hello', timeoutSeconds: 300 },
      },
    });
    expect(cfg.workflows['implement-ticket'].timeoutSeconds).toBe(300);
  });

  it('accepts per-workflow verify command config', () => {
    const cfg = validate({
      ...validInput,
      workflows: {
        'implement-ticket': {
          command: 'echo hello',
          verifyCommand: 'pnpm test',
          verifyTimeoutSeconds: 300,
        },
      },
    });
    expect(cfg.workflows['implement-ticket'].verifyCommand).toBe('pnpm test');
    expect(cfg.workflows['implement-ticket'].verifyTimeoutSeconds).toBe(300);
  });

  it('defaults mutation policy to code except clarify, which is artifacts_only', () => {
    const cfg = validate({
      ...validInput,
      workflows: {
        'implement-ticket': { command: 'echo hello' },
        clarify: { command: 'echo clarify' },
      },
    });

    expect(cfg.workflows['implement-ticket'].mutationPolicy).toBe('code');
    expect(cfg.workflows.clarify.mutationPolicy).toBe('artifacts_only');
  });

  it('accepts explicit workflow mutation policy', () => {
    const cfg = validate({
      ...validInput,
      workflows: {
        inspect: { command: 'echo inspect', mutationPolicy: 'readonly' },
      },
    });

    expect(cfg.workflows.inspect.mutationPolicy).toBe('readonly');
  });

  it('accepts verification attestation config', () => {
    const cfg = validate({
      ...validInput,
      verificationAttestation: { keyId: 'runner-key', secret: 'shared-secret' },
    });

    expect(cfg.verificationAttestation).toEqual({
      keyId: 'runner-key',
      secret: 'shared-secret',
    });
  });

  it('accepts autoClaim config using the runner project scope', () => {
    const cfg = validate({
      ...validInput,
      project: 'tickets',
      workflows: {
        'implement-ticket': { command: 'echo hello' },
        implement: { command: 'echo implement' },
      },
      autoClaim: {
        enabled: true,
        state: 'ready-to-develop',
        workflow: 'implement',
        requireAutoImplement: true,
        agentProfile: 'codex-cli',
      },
    });

    expect(cfg.project).toBe('tickets');
    expect(cfg.autoClaim).toEqual({
      enabled: true,
      project: 'tickets',
      state: 'ready-to-develop',
      workflow: 'implement',
      requireAutoImplement: true,
      agentProfile: 'codex-cli',
    });
  });

  it('accepts autoClaim config when AGENTBOARD_PROJECT provides the scope', () => {
    process.env.AGENTBOARD_PROJECT = 'tickets-env';

    const cfg = validate({
      ...validInput,
      workflows: {
        'implement-ticket': { command: 'echo hello' },
        implement: { command: 'echo implement' },
      },
      autoClaim: {
        enabled: true,
        state: 'ready-to-develop',
        workflow: 'implement',
        requireAutoImplement: true,
        agentProfile: 'codex-cli',
      },
    });

    expect(cfg.project).toBe('tickets-env');
    expect(cfg.autoClaim?.project).toBe('tickets-env');
  });

  it('accepts autoClaim config for opted-in ready-to-develop tasks', () => {
    const cfg = validate({
      ...validInput,
      workflows: {
        implement: { command: 'echo implement' },
      },
      autoClaim: {
        enabled: true,
        project: 'tickets',
        state: 'ready-to-develop',
        workflow: 'implement',
        requireAutoImplement: true,
        agentProfile: 'codex-cli',
      },
    });

    expect(cfg.autoClaim).toEqual({
      enabled: true,
      project: 'tickets',
      state: 'ready-to-develop',
      workflow: 'implement',
      requireAutoImplement: true,
      agentProfile: 'codex-cli',
    });
  });

  it('requires project and a declared workflow when autoClaim is enabled', () => {
    expect(() => validate({
      ...validInput,
      workflows: {
        implement: { command: 'echo implement' },
      },
      autoClaim: {
        enabled: true,
        state: 'ready-to-develop',
        workflow: 'implement',
        agentProfile: 'codex-cli',
      },
    })).toThrow(/project is required when autoClaim.enabled is true/);

    expect(() => validate({
      ...validInput,
      autoClaim: {
        enabled: true,
        project: 'tickets',
        state: 'ready-to-develop',
        workflow: 'missing',
        agentProfile: 'codex-cli',
      },
    })).toThrow(/autoClaim.workflow 'missing' is not declared in workflows/);
  });

  it('accepts local agent executor commands keyed by agent profile executorKey', () => {
    const cfg = validate({
      ...validInput,
      agentExecutors: {
        'codex-cli': {
          command: 'codex exec --cd "$PWD" "$(cat "$AGENTBOARD_CONTEXT_FILE")"',
          timeoutSeconds: 900,
          verifyCommand: 'pnpm test',
        },
        'claude-code': {
          command: 'claude -p --permission-mode acceptEdits "$(cat "$AGENTBOARD_CONTEXT_FILE")"',
        },
      },
    });

    expect(cfg.agentExecutors?.['codex-cli']).toMatchObject({
      command: expect.stringContaining('codex exec'),
      timeoutSeconds: 900,
      verifyCommand: 'pnpm test',
    });
    expect(resolveWorkflowExecution(
      cfg,
      cfg.workflows['implement-ticket'],
      { executorKey: 'codex-cli' },
    )).toMatchObject({
      command: expect.stringContaining('codex exec'),
      commandSource: 'agent_executor',
      agentExecutorKey: 'codex-cli',
      timeoutSeconds: 900,
      verifyCommand: 'pnpm test',
    });
  });

  it('inherits workflow verification when an agent executor only overrides the agent command', () => {
    const cfg = validate({
      ...validInput,
      workflows: {
        'implement-ticket': {
          command: './scripts/default-agent',
          verifyCommand: 'pnpm install --frozen-lockfile --offline && pnpm test',
          verifyTimeoutSeconds: 900,
        },
      },
      agentExecutors: {
        'codex-cli': {
          command: 'codex exec --cd "$PWD" "$(cat "$AGENTBOARD_CONTEXT_FILE")"',
          timeoutSeconds: 900,
        },
      },
    });

    expect(resolveWorkflowExecution(
      cfg,
      cfg.workflows['implement-ticket'],
      { executorKey: 'codex-cli' },
    )).toMatchObject({
      command: expect.stringContaining('codex exec'),
      commandSource: 'agent_executor',
      agentExecutorKey: 'codex-cli',
      timeoutSeconds: 900,
      verifyCommand: 'pnpm install --frozen-lockfile --offline && pnpm test',
      verifyTimeoutSeconds: 900,
    });
  });

  it('falls back to the workflow command when no matching agent executor is configured', () => {
    const cfg = validate(validInput);
    expect(resolveWorkflowExecution(
      cfg,
      cfg.workflows['implement-ticket'],
      { executorKey: 'missing-local-command' },
    )).toMatchObject({
      command: 'echo hello',
      commandSource: 'workflow',
    });
  });

  it('rejects malformed agent executor commands', () => {
    expect(() => validate({
      ...validInput,
      agentExecutors: {
        'codex-cli': { command: '' },
      },
    })).toThrow(/agentExecutors.codex-cli.command is required/);
  });

  it('applies git defaults when no git block is provided', () => {
    const cfg = validate(validInput);
    expect(cfg.git).toEqual({
      remote: 'origin',
      baseBranch: undefined,
      branchTemplate: 'agentboard/{taskKey}-{runId}',
      commitMessageTemplate: '{taskKey}: {taskTitle}\n\nAgentBoard run {runId} ({workflow}).',
      pushOnSuccess: true,
    });
  });

  it('respects explicit git config', () => {
    const cfg = validate({
      ...validInput,
      git: { remote: 'upstream', baseBranch: 'develop', branchTemplate: 'ab/{taskKey}', pushOnSuccess: false },
    });
    expect(cfg.git.remote).toBe('upstream');
    expect(cfg.git.baseBranch).toBe('develop');
    expect(cfg.git.branchTemplate).toBe('ab/{taskKey}');
    expect(cfg.git.pushOnSuccess).toBe(false);
  });

  it('accepts defaultBranch as a git baseBranch alias', () => {
    const cfg = validate({
      ...validInput,
      git: { defaultBranch: 'release' },
    });
    expect(cfg.git.baseBranch).toBe('release');
  });

  it('accepts multiple repos and resolves repo per workflow', () => {
    const cfg = validate({
      ...validInput,
      repo: undefined,
      defaultRepo: 'api',
      repos: [
        { key: 'api', path: '/repos/api' },
        {
          key: 'web',
          path: '/repos/web',
          worktrees: '/tmp/web-worktrees',
          git: { remote: 'upstream', baseBranch: 'develop', branchTemplate: 'web/{taskKey}-{runId}' },
        },
      ],
      workflows: {
        api: { command: 'pnpm test' },
        web: { command: 'pnpm test', repo: 'web' },
      },
    });

    expect(cfg.repo).toBe('/repos/api');
    expect(resolveRepoForWorkflow(cfg, 'api')).toMatchObject({
      key: 'api',
      path: '/repos/api',
      worktrees: '/tmp/worktrees/api',
      git: { remote: 'origin' },
    });
    expect(resolveRepoForWorkflow(cfg, 'web')).toMatchObject({
      key: 'web',
      path: '/repos/web',
      worktrees: '/tmp/web-worktrees',
      git: {
        remote: 'upstream',
        baseBranch: 'develop',
        branchTemplate: 'web/{taskKey}-{runId}',
      },
    });
  });

  it('selects repo by task metadata, workflow config, workflow mapping, technical scope, then default', () => {
    const cfg = validate({
      ...validInput,
      repo: undefined,
      defaultRepo: 'api',
      repos: [
        { key: 'api', path: '/repos/api', workflows: ['mapped'] },
        { key: 'web', path: '/repos/web' },
        { key: 'mobile', path: '/repos/mobile' },
        { key: 'worker', path: '/repos/worker' },
      ],
      workflows: {
        mapped: { command: 'pnpm test' },
        explicit: { command: 'pnpm test', repo: 'web' },
        fallback: { command: 'pnpm test' },
      },
    });

    expect(selectRunnerRepo(cfg, {
      workflow: 'explicit',
      workflowConfig: { repo: 'web' },
      task: { metadata: { repo: 'mobile' } },
    })).toMatchObject({ repo: { key: 'mobile' }, reason: 'task_metadata' });
    expect(selectRunnerRepo(cfg, {
      workflow: 'mapped',
      workflowConfig: { repository: 'web' },
    })).toMatchObject({ repo: { key: 'web' }, reason: 'workflow_config' });
    expect(selectRunnerRepo(cfg, { workflow: 'explicit' }))
      .toMatchObject({ repo: { key: 'web' }, reason: 'workflow' });
    expect(selectRunnerRepo(cfg, { workflow: 'mapped' }))
      .toMatchObject({ repo: { key: 'api' }, reason: 'workflow' });
    expect(selectRunnerRepo(cfg, {
      workflow: 'mapped',
      technicalScope: {
        raw: {},
        affectedRepos: [{ repo: 'worker', reason: 'Worker change', confidence: 'high' }],
        repo: 'worker',
        components: [{ repo: 'worker', pathGlob: 'packages/worker/**', type: 'worker' }],
        noGoZones: [],
      },
    })).toMatchObject({ repo: { key: 'api' }, reason: 'workflow' });
    expect(selectRunnerRepo(cfg, {
      workflow: 'fallback',
      technicalScope: {
        raw: {},
        affectedRepos: [{ repo: 'worker', reason: 'Worker change', confidence: 'high' }],
        repo: 'worker',
        components: [{ repo: 'worker', pathGlob: 'packages/worker/**', type: 'worker' }],
        noGoZones: [],
      },
    })).toMatchObject({ repo: { key: 'worker' }, reason: 'technical_scope' });
    expect(selectRunnerRepo(cfg, { workflow: 'fallback' }))
      .toMatchObject({ repo: { key: 'api' }, reason: 'default' });
  });

  it('rejects ambiguous multi-repo workflow ownership and missing repo worktrees', () => {
    expect(() => validate({
      ...validInput,
      repo: undefined,
      repos: [
        { key: 'api', path: '/repos/api', workflows: ['build'] },
        { key: 'web', path: '/repos/web', workflows: ['build'] },
      ],
    })).toThrow(/workflow 'build' is declared for multiple repos/);

    expect(() => validate({
      ...validInput,
      repo: undefined,
      worktrees: undefined,
      repos: [{ key: 'api', path: '/repos/api' }],
    })).toThrow(/repos\[0\]\.worktrees is required/);
  });

  it('throws when workflow references an undeclared repo', () => {
    expect(() => validate({
      ...validInput,
      repos: [{ key: 'api', path: '/repos/api' }],
      workflows: { web: { command: 'pnpm test', repo: 'web' } },
    })).toThrow(/workflow "web": repo 'web' is not declared in repos/);
  });

  it('throws when defaultRepo is not declared', () => {
    expect(() => validate({
      ...validInput,
      defaultRepo: 'missing',
      repos: [{ key: 'api', path: '/repos/api' }],
    })).toThrow(/defaultRepo 'missing' is not declared in repos/);
  });

  it('throws when git.pushOnSuccess is not a boolean', () => {
    expect(() => validate({ ...validInput, git: { pushOnSuccess: 'yes' } })).toThrow(/git.pushOnSuccess must be a boolean/);
  });

  it('respects explicit poll_interval_seconds and max_parallel', () => {
    const cfg = validate({ ...validInput, poll_interval_seconds: 10, max_parallel: 3 });
    expect(cfg.poll_interval_seconds).toBe(10);
    expect(cfg.max_parallel).toBe(3);
  });

  it('throws when url is missing', () => {
    const { url: _url, ...rest } = validInput;
    expect(() => validate(rest)).toThrow(/url is required/);
  });

  it('throws when worker is missing', () => {
    const { worker: _w, ...rest } = validInput;
    expect(() => validate(rest)).toThrow(/worker is required/);
  });

  it('throws when repo is missing', () => {
    const { repo: _r, ...rest } = validInput;
    expect(() => validate(rest)).toThrow(/repo is required/);
  });

  it('throws when worktrees is missing', () => {
    const { worktrees: _wt, ...rest } = validInput;
    expect(() => validate(rest)).toThrow(/worktrees is required/);
  });

  it('throws when workflows is missing', () => {
    const { workflows: _wf, ...rest } = validInput;
    expect(() => validate(rest)).toThrow(/workflows is required/);
  });

  it('throws when a workflow has no command', () => {
    expect(() =>
      validate({ ...validInput, workflows: { test: { command: '' } } }),
    ).toThrow(/command is required/);
  });

  it('throws when autoClaim is enabled without any project scope', () => {
    expect(() =>
      validate({
        ...validInput,
        workflows: {
          'implement-ticket': { command: 'echo hello' },
          implement: { command: 'echo implement' },
        },
        autoClaim: {
          enabled: true,
          state: 'ready-to-develop',
          workflow: 'implement',
          requireAutoImplement: true,
          agentProfile: 'codex-cli',
        },
      }),
    ).toThrow(/project is required when autoClaim.enabled is true/);
  });

  it('throws when token is missing and AGENTBOARD_TOKEN is not set', () => {
    const { token: _t, ...rest } = validInput;
    expect(() => validate(rest)).toThrow(/token is required/);
  });

  it('AGENTBOARD_TOKEN env overrides yaml token', () => {
    process.env.AGENTBOARD_TOKEN = 'env_token_xyz';
    const cfg = validate(validInput);
    expect(cfg.token).toBe('env_token_xyz');
  });

  it('AGENTBOARD_TOKEN satisfies token requirement when yaml token absent', () => {
    process.env.AGENTBOARD_TOKEN = 'env_only_token';
    const { token: _t, ...rest } = validInput;
    const cfg = validate(rest);
    expect(cfg.token).toBe('env_only_token');
  });

  it('throws when top-level value is not an object', () => {
    expect(() => validate('string')).toThrow(/must be a YAML object/);
    expect(() => validate(null)).toThrow(/must be a YAML object/);
    expect(() => validate(42)).toThrow(/must be a YAML object/);
  });

  it('throws when poll_interval_seconds is negative', () => {
    expect(() => validate({ ...validInput, poll_interval_seconds: -1 })).toThrow(
      /poll_interval_seconds must be a positive number/,
    );
  });

  it('throws when max_parallel is zero', () => {
    expect(() => validate({ ...validInput, max_parallel: 0 })).toThrow(
      /max_parallel must be a positive integer/,
    );
  });

  it('throws when timeoutSeconds is negative', () => {
    expect(() => validate({ ...validInput, timeoutSeconds: -1 })).toThrow(
      /timeoutSeconds must be a positive number/,
    );
  });

  it('throws when timeoutSeconds is greater than or equal to LEASE_TTL_SECONDS', () => {
    expect(() => validate({ ...validInput, timeoutSeconds: LEASE_TTL_SECONDS })).toThrow(
      /timeoutSeconds must be less than LEASE_TTL_SECONDS \(7200\)/,
    );
  });

  it('throws when graceSeconds is not a number', () => {
    expect(() => validate({ ...validInput, graceSeconds: '10' })).toThrow(
      /graceSeconds must be a positive number/,
    );
  });

  it('throws when maxOutputBytes is not positive', () => {
    expect(() => validate({ ...validInput, maxOutputBytes: 0 })).toThrow(
      /maxOutputBytes must be a positive number/,
    );
  });

  it('throws when per-workflow resource limits are invalid', () => {
    expect(() =>
      validate({
        ...validInput,
        workflows: { test: { command: 'echo hello', timeoutSeconds: -1 } },
      }),
    ).toThrow(/workflow "test": timeoutSeconds must be a positive number/);

    expect(() =>
      validate({
        ...validInput,
        workflows: { test: { command: 'echo hello', graceSeconds: '10' } },
      }),
    ).toThrow(/workflow "test": graceSeconds must be a positive number/);

    expect(() =>
      validate({
        ...validInput,
        workflows: { test: { command: 'echo hello', maxOutputBytes: 0 } },
      }),
    ).toThrow(/workflow "test": maxOutputBytes must be a positive number/);

    expect(() =>
      validate({
        ...validInput,
        workflows: { test: { command: 'echo hello', timeoutSeconds: LEASE_TTL_SECONDS } },
      }),
    ).toThrow(/workflow "test": timeoutSeconds must be less than LEASE_TTL_SECONDS \(7200\)/);
  });

  it('throws when per-workflow verifyCommand is not a string', () => {
    expect(() =>
      validate({
        ...validInput,
        workflows: { test: { command: 'echo hello', verifyCommand: 42 } },
      }),
    ).toThrow(/workflow "test": verifyCommand must be a string/);
  });

  it('throws when per-workflow mutationPolicy is invalid', () => {
    expect(() =>
      validate({
        ...validInput,
        workflows: { test: { command: 'echo hello', mutationPolicy: 'mutable' } },
      }),
    ).toThrow(/workflow "test": mutationPolicy must be one of code, artifacts_only, readonly/);
  });

  it('throws when verification attestation config is incomplete', () => {
    expect(() =>
      validate({
        ...validInput,
        verificationAttestation: { keyId: 'runner-key' },
      }),
    ).toThrow(/verificationAttestation.secret is required/);
  });

  it('throws when per-workflow verifyTimeoutSeconds is greater than or equal to LEASE_TTL_SECONDS', () => {
    expect(() =>
      validate({
        ...validInput,
        workflows: {
          test: {
            command: 'echo hello',
            verifyCommand: 'pnpm test',
            verifyTimeoutSeconds: LEASE_TTL_SECONDS,
          },
        },
      }),
    ).toThrow(/workflow "test": verifyTimeoutSeconds must be less than LEASE_TTL_SECONDS \(7200\)/);
  });

  it('throws when per-workflow verifyTimeoutSeconds is negative', () => {
    expect(() =>
      validate({
        ...validInput,
        workflows: {
          test: {
            command: 'echo hello',
            verifyCommand: 'pnpm test',
            verifyTimeoutSeconds: -1,
          },
        },
      }),
    ).toThrow(/workflow "test": verifyTimeoutSeconds must be a positive number/);
  });
});
