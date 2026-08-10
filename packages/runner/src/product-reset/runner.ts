import {
  AgentJobResultSchema,
  type AgentJobClaimResponse,
  type AgentJobCompleteResponse,
  type AgentJobResult,
  type AgentJobFailResponse,
  type AgentJobHeartbeatResponse,
  type RunnerHeartbeatInput,
  type RunnerRegistration,
} from '@agentboard/contracts';

import type { ProductResetRunnerConfig } from './config.js';
import { verifyRepositoryMappings, type VerifiedRepositoryMapping } from './git.js';
import { spawnArgv, type SpawnArgvResult } from './process.js';

export interface ProductResetRunnerApi {
  heartbeatRunner(
    projectId: string,
    runnerId: string,
    input?: RunnerHeartbeatInput,
  ): Promise<RunnerRegistration>;
  claimAgentJob(
    projectId: string,
    input: { leaseDurationSeconds: number },
  ): Promise<AgentJobClaimResponse | null>;
  heartbeatAgentJob(
    projectId: string,
    jobId: string,
    input: { lease: AgentJobClaimResponse['lease']; extendBySeconds: number },
  ): Promise<AgentJobHeartbeatResponse>;
  completeAgentJob(
    projectId: string,
    jobId: string,
    input: { lease: AgentJobClaimResponse['lease']; result: AgentJobResult },
  ): Promise<AgentJobCompleteResponse>;
  failAgentJob(
    projectId: string,
    jobId: string,
    input: { lease: AgentJobClaimResponse['lease']; error: string; retryable: boolean },
  ): Promise<AgentJobFailResponse>;
}

export type ProductResetRunOutcome =
  | { status: 'idle' }
  | { status: 'completed'; jobId: string; result: AgentJobResult }
  | { status: 'failed'; jobId: string; retryable: boolean; reason: string }
  | { status: 'lease_lost'; jobId: string };

export async function runProductResetOnce(
  api: ProductResetRunnerApi,
  config: ProductResetRunnerConfig,
  signal?: AbortSignal,
): Promise<ProductResetRunOutcome> {
  await api.heartbeatRunner(config.projectId, config.runnerId, {
    capabilities: config.capabilities,
  });
  if (signal?.aborted) return { status: 'idle' };

  const claim = await api.claimAgentJob(config.projectId, {
    leaseDurationSeconds: config.leaseSeconds,
  });
  if (!claim) return { status: 'idle' };
  if (claim.lease.ownerId !== config.runnerId) {
    throw new Error('claimed agent job lease owner does not match configured runner');
  }

  if (!supportsClaimedJob(config, claim)) {
    return await failClaim(api, config, claim, 'runner capability does not support claimed job', false);
  }

  let repositories: VerifiedRepositoryMapping[];
  try {
    repositories = resolveClaimMappings(config, claim);
    await verifyRepositoryMappings(repositories, {
      timeoutMs: Math.min(config.timeoutSeconds * 1_000, 10_000),
      graceMs: config.graceSeconds * 1_000,
    });
  } catch {
    return await failClaim(api, config, claim, 'repository mapping verification failed', false);
  }

  if (signal?.aborted) {
    return await failClaim(api, config, claim, 'runner shutdown before agent start', true);
  }

  return await executeClaim(api, config, claim, repositories, signal);
}

function resolveClaimMappings(
  config: ProductResetRunnerConfig,
  claim: AgentJobClaimResponse,
): VerifiedRepositoryMapping[] {
  const mappings: VerifiedRepositoryMapping[] = [];
  const seenKeys = new Set<string>();
  for (const item of claim.context.repositories) {
    if (seenKeys.has(item.mappingKey)) {
      throw new Error('duplicate repository mapping key in claim context');
    }
    const localPath = config.mappings[item.mappingKey];
    if (!localPath) throw new Error('claim repository mapping is not configured locally');
    seenKeys.add(item.mappingKey);
    mappings.push({
      mappingKey: item.mappingKey,
      repository: item.repository,
      localPath,
    });
  }
  return mappings;
}

async function executeClaim(
  api: ProductResetRunnerApi,
  config: ProductResetRunnerConfig,
  claim: AgentJobClaimResponse,
  repositories: VerifiedRepositoryMapping[],
  signal?: AbortSignal,
): Promise<ProductResetRunOutcome> {
  const commandController = new AbortController();
  const onAbort = () => commandController.abort();
  if (signal?.aborted) commandController.abort();
  signal?.addEventListener('abort', onAbort, { once: true });

  let lease = claim.lease;
  let leaseLost = false;
  let stopped = false;
  let heartbeatInFlight: Promise<void> | undefined;
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined;

  const heartbeat = async (): Promise<void> => {
    if (stopped || leaseLost || heartbeatInFlight) return;
    heartbeatInFlight = api.heartbeatAgentJob(config.projectId, claim.job.id, {
      lease,
      extendBySeconds: config.leaseSeconds,
    }).then((response) => {
      lease = response.lease;
    }).catch(() => {
      leaseLost = true;
      commandController.abort();
    }).finally(() => {
      heartbeatInFlight = undefined;
    });
    await heartbeatInFlight;
  };

  heartbeatTimer = setInterval(() => {
    void heartbeat();
  }, config.heartbeatSeconds * 1_000);

  let commandResult: SpawnArgvResult;
  try {
    commandResult = await spawnArgv({
      command: config.command,
      args: config.args,
      cwd: repositories[0]?.localPath ?? process.cwd(),
      input: JSON.stringify({
        job: claim.job,
        context: claim.context,
        repositories: repositories.map(repository => ({
          mappingKey: repository.mappingKey,
          repository: repository.repository,
          localPath: repository.localPath,
        })),
      }),
      timeoutMs: config.timeoutSeconds * 1_000,
      graceMs: config.graceSeconds * 1_000,
      maxStdoutBytes: config.maxStdoutBytes,
      maxStderrBytes: config.maxStderrBytes,
      signal: commandController.signal,
    });
  } finally {
    stopped = true;
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    if (heartbeatInFlight) await heartbeatInFlight;
    signal?.removeEventListener('abort', onAbort);
  }

  if (leaseLost) return { status: 'lease_lost', jobId: claim.job.id };
  if (signal?.aborted || commandResult.cancelled) {
    return await failClaim(api, config, claim, 'runner shutdown before job completion', true, lease);
  }
  if (commandResult.timedOut) {
    return await failClaim(api, config, claim, 'agent command timed out', true, lease);
  }
  if (commandResult.outputLimitExceeded) {
    return await failClaim(api, config, claim, 'agent output exceeded configured limit', false, lease);
  }
  if (commandResult.exitCode !== 0) {
    return await failClaim(api, config, claim, 'agent command failed', false, lease);
  }

  let result: AgentJobResult;
  try {
    result = parseAgentResult(commandResult.stdout);
  } catch {
    return await failClaim(api, config, claim, 'agent stdout did not contain a valid result', false, lease);
  }
  if (resultContainsLocalPath(result, repositories)) {
    return await failClaim(api, config, claim, 'agent result contained a local repository path', false, lease);
  }
  if (!resultMatchesClaim(claim, result)) {
    return await failClaim(api, config, claim, 'agent result kind does not match claimed job primitive', false, lease);
  }
  await api.completeAgentJob(config.projectId, claim.job.id, { lease, result });
  return { status: 'completed', jobId: claim.job.id, result };
}

function supportsClaimedJob(
  config: ProductResetRunnerConfig,
  claim: AgentJobClaimResponse,
): boolean {
  const payload = claim.job.payload;
  if (payload.primitive === 'execution') {
    return config.capabilities.some(capability =>
      capability.kind === 'execution' && capability.stages.includes(payload.stage));
  }
  return config.capabilities.some(capability =>
    capability.kind === 'collaborative_edit' && capability.stages.includes(payload.stage));
}

function resultMatchesClaim(claim: AgentJobClaimResponse, result: AgentJobResult): boolean {
  if (claim.job.payload.primitive === 'execution') {
    return result.kind === 'execution_completed' || result.kind === 'execution_failed';
  }
  return result.kind === 'question' || result.kind === 'proposal';
}

function parseAgentResult(stdout: string): AgentJobResult {
  if (!stdout.trim()) throw new Error('empty agent stdout');
  let raw: unknown;
  try {
    raw = JSON.parse(stdout);
  } catch {
    throw new Error('agent stdout is not JSON');
  }
  const parsed = AgentJobResultSchema.safeParse(raw);
  if (!parsed.success) throw new Error('agent stdout is not an AgentJobResult');
  return parsed.data;
}

function resultContainsLocalPath(
  result: AgentJobResult,
  repositories: VerifiedRepositoryMapping[],
): boolean {
  const serialized = JSON.stringify(result);
  return repositories.some(repository => serialized.includes(repository.localPath));
}

async function failClaim(
  api: ProductResetRunnerApi,
  config: ProductResetRunnerConfig,
  claim: AgentJobClaimResponse,
  error: string,
  retryable: boolean,
  lease = claim.lease,
): Promise<ProductResetRunOutcome> {
  await api.failAgentJob(config.projectId, claim.job.id, {
    lease,
    error,
    retryable,
  });
  return { status: 'failed', jobId: claim.job.id, retryable, reason: error };
}
