import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentJobClaimResponse } from '@agentboard/contracts';

const spawnArgvMock = vi.hoisted(() => vi.fn());
const verifyRepositoryMappingsMock = vi.hoisted(() => vi.fn());
vi.mock('./process.js', () => ({ spawnArgv: spawnArgvMock }));
vi.mock('./git.js', () => ({ verifyRepositoryMappings: verifyRepositoryMappingsMock }));

import { runProductResetOnce } from './runner.js';
import type { ProductResetRunnerConfig } from './config.js';

const config: ProductResetRunnerConfig = {
  url: 'https://agentboard.example.test',
  projectId: 'project-1',
  token: 'runner-secret',
  runnerId: 'runner-1',
  runnerKey: 'runner-key',
  runnerName: 'runner',
  runnerVersion: 'test',
  protocolVersion: 'product-reset.v1',
  capabilities: [{ kind: 'collaborative_edit', stages: ['business_refinement'] }],
  command: 'agent',
  args: ['--stdio'],
  pollSeconds: 1,
  leaseSeconds: 60,
  heartbeatSeconds: 1,
  timeoutSeconds: 10,
  graceSeconds: 1,
  maxStdoutBytes: 10_000,
  maxStderrBytes: 10_000,
  mappings: { payments: '/customer/repos/payments' },
};

const result = {
  kind: 'question' as const,
  question: { prompt: 'Need scope?', rationale: 'The scope is ambiguous.', evidence: [] },
};

describe('product-reset runner claim loop', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('handles a multi-repo claim and keeps local paths out of API mutations', async () => {
    const api = fakeApi(claim({
      repositories: [
        repositoryMapping('payments', 'payments'),
        repositoryMapping('shared', 'shared'),
      ],
    }));
    const localConfig = { ...config, mappings: {
      payments: '/customer/repos/payments',
      shared: '/customer/repos/shared',
    } };
    verifyRepositoryMappingsMock.mockResolvedValue(undefined);
    spawnArgvMock.mockResolvedValue(commandResult(JSON.stringify(result)));

    const outcome = await runProductResetOnce(api, localConfig);

    expect(outcome).toMatchObject({ status: 'completed', jobId: 'job-1' });
    const stdin = JSON.parse(spawnArgvMock.mock.calls[0]?.[0].input as string) as {
      repositories: Array<{ mappingKey: string; localPath: string }>;
    };
    expect(stdin.repositories).toEqual([
      { mappingKey: 'payments', repository: expect.any(Object), localPath: '/customer/repos/payments' },
      { mappingKey: 'shared', repository: expect.any(Object), localPath: '/customer/repos/shared' },
    ]);
    expect(JSON.stringify(api.completeAgentJob.mock.calls[0]?.[2])).not.toContain('/customer/repos/');
    expect(api.failAgentJob).not.toHaveBeenCalled();
  });

  it('fails missing and duplicate mappings without sending paths to AgentBoard', async () => {
    const missingApi = fakeApi(claim({ repositories: [repositoryMapping('missing', 'payments')] }));
    const missingOutcome = await runProductResetOnce(missingApi, config);
    expect(missingOutcome).toMatchObject({ status: 'failed', retryable: false });
    expect(missingApi.failAgentJob.mock.calls[0]?.[2].error).not.toContain('/customer/');

    const duplicateApi = fakeApi(claim({
      repositories: [repositoryMapping('payments', 'payments'), repositoryMapping('payments', 'payments')],
    }));
    const duplicateOutcome = await runProductResetOnce(duplicateApi, config);
    expect(duplicateOutcome).toMatchObject({ status: 'failed', retryable: false });
    expect(duplicateApi.failAgentJob).toHaveBeenCalledTimes(1);
  });

  it('heartbeats with the current lease and fences completion with its replacement', async () => {
    const api = fakeApi(claim({ repositories: [repositoryMapping('payments', 'payments')] }));
    verifyRepositoryMappingsMock.mockResolvedValue(undefined);
    spawnArgvMock.mockImplementation(async () => {
      await new Promise(resolve => setTimeout(resolve, 20));
      return commandResult(JSON.stringify(result));
    });
    api.heartbeatAgentJob.mockResolvedValue({ lease: lease('fence-2') });
    const localConfig = { ...config, heartbeatSeconds: 0.005 };

    await runProductResetOnce(api, localConfig);

    expect(api.heartbeatAgentJob).toHaveBeenCalled();
    expect(api.heartbeatAgentJob.mock.calls[0]?.[2].lease.fencingToken).toBe('fence-1');
    expect(api.completeAgentJob.mock.calls[0]?.[2].lease.fencingToken).toBe('fence-2');
  });

  it('does not complete or fail after a fenced heartbeat is lost', async () => {
    const api = fakeApi(claim({ repositories: [repositoryMapping('payments', 'payments')] }));
    verifyRepositoryMappingsMock.mockResolvedValue(undefined);
    api.heartbeatAgentJob.mockRejectedValue(new Error('fenced')); 
    spawnArgvMock.mockImplementation(async () => {
      await new Promise(resolve => setTimeout(resolve, 20));
      return commandResult(JSON.stringify(result));
    });

    const outcome = await runProductResetOnce(api, { ...config, heartbeatSeconds: 0.005 });

    expect(outcome.status).toBe('lease_lost');
    expect(api.completeAgentJob).not.toHaveBeenCalled();
    expect(api.failAgentJob).not.toHaveBeenCalled();
  });

  it('fails timeout, output-limit and invalid-result outcomes with bounded reasons', async () => {
    for (const processResult of [
      { ...commandResult(''), timedOut: true },
      { ...commandResult(''), outputLimitExceeded: true },
      { ...commandResult('not-json'), stderr: '/customer/repos/payments secret-stderr' },
    ]) {
      const api = fakeApi(claim({ repositories: [repositoryMapping('payments', 'payments')] }));
      verifyRepositoryMappingsMock.mockResolvedValue(undefined);
      spawnArgvMock.mockResolvedValue(processResult);
      const outcome = await runProductResetOnce(api, config);
      expect(outcome.status).toBe('failed');
      expect(api.completeAgentJob).not.toHaveBeenCalled();
      expect(JSON.stringify(api.failAgentJob.mock.calls[0]?.[2])).not.toContain('not-json');
      expect(JSON.stringify(api.failAgentJob.mock.calls[0]?.[2])).not.toContain('/customer/repos/');
      expect(JSON.stringify(api.failAgentJob.mock.calls[0]?.[2])).not.toContain('secret-stderr');
    }
  });

  it('reports shutdown as retryable while the lease is still owned', async () => {
    const api = fakeApi(claim({ repositories: [repositoryMapping('payments', 'payments')] }));
    verifyRepositoryMappingsMock.mockResolvedValue(undefined);
    spawnArgvMock.mockResolvedValue({ ...commandResult(''), cancelled: true });

    const outcome = await runProductResetOnce(api, config, new AbortController().signal);

    expect(outcome).toMatchObject({ status: 'failed', retryable: true });
    expect(api.failAgentJob.mock.calls[0]?.[2].lease.fencingToken).toBe('fence-1');
  });

  it('rejects an otherwise valid result that would egress a local path', async () => {
    const api = fakeApi(claim({ repositories: [repositoryMapping('payments', 'payments')] }));
    verifyRepositoryMappingsMock.mockResolvedValue(undefined);
    spawnArgvMock.mockResolvedValue(commandResult(JSON.stringify({
      kind: 'question',
      question: {
        prompt: '/customer/repos/payments must be reviewed',
        rationale: 'scope',
        evidence: [],
      },
    })));

    const outcome = await runProductResetOnce(api, config);

    expect(outcome).toMatchObject({ status: 'failed', retryable: false });
    expect(api.completeAgentJob).not.toHaveBeenCalled();
    expect(JSON.stringify(api.failAgentJob.mock.calls[0]?.[2])).not.toContain('/customer/repos/payments');
  });

  it('executes implementation jobs only with the declared execution capability', async () => {
    const api = fakeApi(executionClaim({ repositories: [repositoryMapping('payments', 'payments')] }));
    const executionConfig = {
      ...config,
      capabilities: [{ kind: 'execution' as const, stages: ['implementation' as const] }],
    };
    const executionResult = { kind: 'execution_completed' as const, deliveries: [] };
    verifyRepositoryMappingsMock.mockResolvedValue(undefined);
    spawnArgvMock.mockResolvedValue(commandResult(JSON.stringify(executionResult)));

    const outcome = await runProductResetOnce(api, executionConfig);

    expect(outcome).toMatchObject({ status: 'completed', jobId: 'job-1', result: executionResult });
    expect(api.completeAgentJob).toHaveBeenCalledWith('project-1', 'job-1', expect.objectContaining({ result: executionResult }));
    expect(api.failAgentJob).not.toHaveBeenCalled();
  });

  it('does not start an execution job when the local config lacks implementation capability', async () => {
    const api = fakeApi(executionClaim({ repositories: [repositoryMapping('payments', 'payments')] }));

    const outcome = await runProductResetOnce(api, config);

    expect(outcome).toMatchObject({
      status: 'failed',
      retryable: false,
      reason: 'runner capability does not support claimed job',
    });
    expect(spawnArgvMock).not.toHaveBeenCalled();
    expect(api.failAgentJob).toHaveBeenCalledTimes(1);
  });

  it('rejects collaborative results from an execution job before completion', async () => {
    const api = fakeApi(executionClaim({ repositories: [repositoryMapping('payments', 'payments')] }));
    const executionConfig = {
      ...config,
      capabilities: [{ kind: 'execution' as const, stages: ['implementation' as const] }],
    };
    verifyRepositoryMappingsMock.mockResolvedValue(undefined);
    spawnArgvMock.mockResolvedValue(commandResult(JSON.stringify(result)));

    const outcome = await runProductResetOnce(api, executionConfig);

    expect(outcome).toMatchObject({
      status: 'failed',
      retryable: false,
      reason: 'agent result kind does not match claimed job primitive',
    });
    expect(api.completeAgentJob).not.toHaveBeenCalled();
  });
});

function fakeApi(currentClaim: AgentJobClaimResponse) {
  return {
    heartbeatRunner: vi.fn().mockResolvedValue({}),
    claimAgentJob: vi.fn().mockResolvedValue(currentClaim),
    heartbeatAgentJob: vi.fn(),
    completeAgentJob: vi.fn().mockResolvedValue({ status: 'succeeded', result }),
    failAgentJob: vi.fn().mockResolvedValue({ status: 'failed', error: 'failed', retryable: false }),
  };
}

function claim(input: { repositories: unknown[] }): AgentJobClaimResponse {
  return {
    job: {
      id: 'job-1',
      projectId: 'project-1',
      status: 'running',
      payload: { primitive: 'collaborative_edit', sessionId: 'session-1', stage: 'business_refinement' },
      result: null,
      attempts: 1,
      createdAt: '2026-08-10T10:00:00.000Z',
      updatedAt: '2026-08-10T10:00:00.000Z',
    },
    lease: lease('fence-1'),
    context: {
      jiraIssue: {
        identity: { provider: 'jira', siteUrl: 'https://acme.atlassian.net', projectKey: 'APP', issueKey: 'APP-1', issueId: '1' },
        revision: { revision: 'v1', hash: 'sha256:hash' },
        fields: { summary: 'Payments', description: null, labels: [], customFields: {} },
      },
      conversation: [],
      repositories: input.repositories as AgentJobClaimResponse['context']['repositories'],
      confluenceInputs: [],
      evidence: [],
    },
  };
}

function executionClaim(input: { repositories: unknown[] }): AgentJobClaimResponse {
  const current = claim(input);
  return {
    ...current,
    job: {
      ...current.job,
      payload: { primitive: 'execution', sessionId: 'execution-1', stage: 'implementation' },
    },
  };
}

function repositoryMapping(mappingKey: string, name: string) {
  return {
    repository: {
      provider: 'github' as const,
      repositoryId: name === 'payments' ? '1' : '2',
      owner: 'acme',
      name,
      fullName: `acme/${name}`,
      webUrl: `https://github.com/acme/${name}`,
      defaultBranch: 'main',
    },
    mappingKey,
  };
}

function lease(fencingToken: string) {
  return {
    ownerId: 'runner-1',
    fencingToken,
    expiresAt: '2026-08-10T10:10:00.000Z',
  };
}

function commandResult(stdout: string) {
  return {
    exitCode: 0,
    stdout,
    stderr: '',
    timedOut: false,
    cancelled: false,
    outputLimitExceeded: false,
  };
}
