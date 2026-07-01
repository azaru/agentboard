import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { parse as parseYaml } from 'yaml';

export interface WorkflowConfig {
  command: string;
  mutationPolicy?: MutationPolicy;
  timeoutSeconds?: number;
  graceSeconds?: number;
  maxOutputBytes?: number;
  // Verify and acceptance command checks run in the worktree cwd with
  // .agentboard/context/acceptance.json available; test/manual criteria are reported as skipped.
  verifyCommand?: string;
  verifyTimeoutSeconds?: number;
}

export type MutationPolicy = 'code' | 'artifacts_only' | 'readonly';

export interface AgentExecutorCommandConfig {
  command: string;
  timeoutSeconds?: number;
  graceSeconds?: number;
  maxOutputBytes?: number;
  verifyCommand?: string;
  verifyTimeoutSeconds?: number;
}

export interface RunnerGitConfig {
  remote: string;
  baseBranch?: string;
  branchTemplate: string;
  commitMessageTemplate: string;
  pushOnSuccess: boolean;
}

export interface RunnerRepoConfig {
  key: string;
  path: string;
  worktrees: string;
  git: RunnerGitConfig;
}

export interface RunnerAutoClaimConfig {
  enabled: boolean;
  project: string;
  state: string;
  workflow: string;
  requireAutoImplement: boolean;
  agentProfile: string;
}

export interface RunnerConfig {
  url: string;
  token: string;
  worker: string;
  project?: string;
  repo: string;
  worktrees: string;
  poll_interval_seconds: number;
  max_parallel: number;
  timeoutSeconds: number;
  graceSeconds: number;
  maxOutputBytes: number;
  workflows: Record<string, WorkflowConfig>;
  autoClaim?: RunnerAutoClaimConfig;
  agentExecutors?: Record<string, AgentExecutorCommandConfig>;
  verificationAttestation?: {
    keyId: string;
    secret: string;
  };
  git: RunnerGitConfig;
}

export type WorkflowExecutionConfig = WorkflowConfig & {
  commandSource: 'workflow' | 'agent_executor';
  agentExecutorKey?: string;
};

export const DEFAULT_RUNNER_REPO_KEY = 'default';
export const DEFAULT_BRANCH_TEMPLATE = 'agentboard/{taskKey}-{runId}';
export const DEFAULT_COMMIT_MESSAGE_TEMPLATE =
  '{taskKey}: {taskTitle}\n\nAgentBoard run {runId} ({workflow}).';
export const LEASE_TTL_SECONDS = 7200;

function isPositiveNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function optionalTrimmedString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function defaultMutationPolicy(workflowName: string): MutationPolicy {
  return workflowName === 'clarify' ? 'artifacts_only' : 'code';
}

function parseMutationPolicy(value: unknown, workflowName: string): MutationPolicy {
  if (value === undefined) return defaultMutationPolicy(workflowName);
  return value as MutationPolicy;
}

function defaultGitConfig(gitConfig: Record<string, unknown> = {}): RunnerGitConfig {
  return {
    remote: optionalTrimmedString(gitConfig['remote']) ?? 'origin',
    baseBranch: optionalTrimmedString(gitConfig['baseBranch']) ??
      optionalTrimmedString(gitConfig['defaultBranch']),
    branchTemplate:
      optionalTrimmedString(gitConfig['branchTemplate'])
        ? optionalTrimmedString(gitConfig['branchTemplate'])!
        : DEFAULT_BRANCH_TEMPLATE,
    commitMessageTemplate:
      optionalTrimmedString(gitConfig['commitMessageTemplate'])
        ? optionalTrimmedString(gitConfig['commitMessageTemplate'])!
        : DEFAULT_COMMIT_MESSAGE_TEMPLATE,
    pushOnSuccess:
      typeof gitConfig['pushOnSuccess'] === 'boolean' ? gitConfig['pushOnSuccess'] : true,
  };
}

function validateGitConfig(
  errors: string[],
  gitConfig: Record<string, unknown>,
  prefix: string,
): void {
  for (const key of ['remote', 'baseBranch', 'defaultBranch', 'branchTemplate', 'commitMessageTemplate'] as const) {
    if (gitConfig[key] !== undefined) {
      if (typeof gitConfig[key] !== 'string') {
        errors.push(`${prefix}.${key} must be a string`);
      } else if (!gitConfig[key].trim()) {
        errors.push(`${prefix}.${key} must not be empty`);
      }
    }
  }
  if (gitConfig['pushOnSuccess'] !== undefined && typeof gitConfig['pushOnSuccess'] !== 'boolean') {
    errors.push(`${prefix}.pushOnSuccess must be a boolean`);
  }
}

export function loadConfig(configPath: string): RunnerConfig {
  let raw: string;
  try {
    raw = readFileSync(configPath, 'utf8');
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to read runner config at ${configPath}: ${msg}`);
  }

  let parsed: unknown;
  try {
    parsed = parseYaml(raw);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to parse runner config YAML: ${msg}`);
  }

  return validate(parsed);
}

export function validate(parsed: unknown): RunnerConfig {
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('runner.yaml must be a YAML object');
  }

  const obj = parsed as Record<string, unknown>;

  const errors: string[] = [];

  if (!obj.url || typeof obj.url !== 'string') {
    errors.push('url is required and must be a string');
  }

  // token may be overridden by env; still validate if present
  if (obj.token !== undefined && typeof obj.token !== 'string') {
    errors.push('token must be a string');
  }

  if (!obj.worker || typeof obj.worker !== 'string') {
    errors.push('worker is required and must be a string');
  }

  if (obj.project !== undefined && !optionalTrimmedString(obj.project)) {
    errors.push('project must be a non-empty string');
  }

  const topLevelRepoPath = optionalTrimmedString(obj.repo);
  const topLevelWorktrees = optionalTrimmedString(obj.worktrees);

  if (obj.repo !== undefined && typeof obj.repo !== 'string') {
    errors.push('repo must be a string');
  } else if (topLevelRepoPath && !isAbsolute(topLevelRepoPath)) {
    errors.push('repo must be an absolute path');
  }

  if (obj.worktrees !== undefined && typeof obj.worktrees !== 'string') {
    errors.push('worktrees must be a string');
  } else if (topLevelWorktrees && !isAbsolute(topLevelWorktrees)) {
    errors.push('worktrees must be an absolute path');
  }

  if (
    obj.poll_interval_seconds !== undefined &&
    (typeof obj.poll_interval_seconds !== 'number' || obj.poll_interval_seconds <= 0)
  ) {
    errors.push('poll_interval_seconds must be a positive number');
  }

  if (
    obj.max_parallel !== undefined &&
    (typeof obj.max_parallel !== 'number' || obj.max_parallel < 1)
  ) {
    errors.push('max_parallel must be a positive integer');
  }

  for (const key of ['timeoutSeconds', 'graceSeconds', 'maxOutputBytes'] as const) {
    if (obj[key] !== undefined && !isPositiveNumber(obj[key])) {
      errors.push(`${key} must be a positive number`);
    }
  }

  if (typeof obj.timeoutSeconds === 'number' && obj.timeoutSeconds >= LEASE_TTL_SECONDS) {
    errors.push(`timeoutSeconds must be less than LEASE_TTL_SECONDS (${LEASE_TTL_SECONDS})`);
  }

  if (!obj.workflows || typeof obj.workflows !== 'object') {
    errors.push('workflows is required and must be an object');
  } else {
    const wf = obj.workflows as Record<string, unknown>;
    for (const [name, cfg] of Object.entries(wf)) {
      if (typeof cfg !== 'object' || cfg === null) {
        errors.push(`workflow "${name}" must be an object`);
      } else {
        const wfCfg = cfg as Record<string, unknown>;
        if (!wfCfg.command || typeof wfCfg.command !== 'string') {
          errors.push(`workflow "${name}": command is required and must be a string`);
        }
        if (wfCfg.repo !== undefined) {
          errors.push(`workflow "${name}": repo is not supported in Phase 0; the runner always uses the single configured repo`);
        }
        if (
          wfCfg.mutationPolicy !== undefined &&
          !['code', 'artifacts_only', 'readonly'].includes(String(wfCfg.mutationPolicy))
        ) {
          errors.push(`workflow "${name}": mutationPolicy must be one of code, artifacts_only, readonly`);
        }
        if (wfCfg.verifyCommand !== undefined && typeof wfCfg.verifyCommand !== 'string') {
          errors.push(`workflow "${name}": verifyCommand must be a string`);
        }
        if (wfCfg.verifyTimeoutSeconds !== undefined && !isPositiveNumber(wfCfg.verifyTimeoutSeconds)) {
          errors.push(`workflow "${name}": verifyTimeoutSeconds must be a positive number`);
        }
        for (const key of ['timeoutSeconds', 'graceSeconds', 'maxOutputBytes'] as const) {
          if (wfCfg[key] !== undefined && !isPositiveNumber(wfCfg[key])) {
            errors.push(`workflow "${name}": ${key} must be a positive number`);
          }
        }
        if (typeof wfCfg.timeoutSeconds === 'number' && wfCfg.timeoutSeconds >= LEASE_TTL_SECONDS) {
          errors.push(`workflow "${name}": timeoutSeconds must be less than LEASE_TTL_SECONDS (${LEASE_TTL_SECONDS})`);
        }
        if (
          typeof wfCfg.verifyTimeoutSeconds === 'number' &&
          wfCfg.verifyTimeoutSeconds >= LEASE_TTL_SECONDS
        ) {
          errors.push(`workflow "${name}": verifyTimeoutSeconds must be less than LEASE_TTL_SECONDS (${LEASE_TTL_SECONDS})`);
        }
      }
    }
  }

  let autoClaim: RunnerAutoClaimConfig | undefined;
  const runnerProject = optionalTrimmedString(process.env.AGENTBOARD_PROJECT) ??
    optionalTrimmedString(obj.project);
  if (obj.autoClaim !== undefined) {
    if (typeof obj.autoClaim !== 'object' || obj.autoClaim === null || Array.isArray(obj.autoClaim)) {
      errors.push('autoClaim must be an object');
    } else {
      const rawAutoClaim = obj.autoClaim as Record<string, unknown>;
      if (rawAutoClaim['enabled'] !== undefined && typeof rawAutoClaim['enabled'] !== 'boolean') {
        errors.push('autoClaim.enabled must be a boolean');
      }
      if (rawAutoClaim['requireAutoImplement'] !== undefined && typeof rawAutoClaim['requireAutoImplement'] !== 'boolean') {
        errors.push('autoClaim.requireAutoImplement must be a boolean');
      }
      const enabled = rawAutoClaim['enabled'] === true;
      const project = optionalTrimmedString(rawAutoClaim['project']) ?? runnerProject;
      const state = optionalTrimmedString(rawAutoClaim['state']);
      const workflow = optionalTrimmedString(rawAutoClaim['workflow']);
      const agentProfile = optionalTrimmedString(rawAutoClaim['agentProfile']);
      if (enabled) {
        if (!project) errors.push('project is required when autoClaim.enabled is true (set runner project, autoClaim.project, or AGENTBOARD_PROJECT env)');
        if (!state) errors.push('autoClaim.state is required and must be a string when autoClaim.enabled is true');
        if (!workflow) errors.push('autoClaim.workflow is required and must be a string when autoClaim.enabled is true');
        if (!agentProfile) errors.push('autoClaim.agentProfile is required and must be a string when autoClaim.enabled is true');
      }
      if (rawAutoClaim['project'] !== undefined && typeof rawAutoClaim['project'] !== 'string') {
        errors.push('autoClaim.project must be a string');
      }
      if (rawAutoClaim['state'] !== undefined && typeof rawAutoClaim['state'] !== 'string') {
        errors.push('autoClaim.state must be a string');
      }
      if (rawAutoClaim['workflow'] !== undefined && typeof rawAutoClaim['workflow'] !== 'string') {
        errors.push('autoClaim.workflow must be a string');
      }
      if (rawAutoClaim['agentProfile'] !== undefined && typeof rawAutoClaim['agentProfile'] !== 'string') {
        errors.push('autoClaim.agentProfile must be a string');
      }
      if (workflow && obj.workflows && typeof obj.workflows === 'object' && !Array.isArray(obj.workflows)) {
        const workflows = obj.workflows as Record<string, unknown>;
        if (!workflows[workflow]) {
          errors.push(`autoClaim.workflow '${workflow}' is not declared in workflows`);
        }
      }
      autoClaim = {
        enabled,
        project: project ?? '',
        state: state ?? 'ready-to-develop',
        workflow: workflow ?? 'implement',
        requireAutoImplement: typeof rawAutoClaim['requireAutoImplement'] === 'boolean'
          ? rawAutoClaim['requireAutoImplement']
          : true,
        agentProfile: agentProfile ?? '',
      };
    }
  }

  const agentExecutors: Record<string, AgentExecutorCommandConfig> = {};
  if (obj.agentExecutors !== undefined) {
    if (typeof obj.agentExecutors !== 'object' || obj.agentExecutors === null || Array.isArray(obj.agentExecutors)) {
      errors.push('agentExecutors must be an object');
    } else {
      for (const [key, rawExecutor] of Object.entries(obj.agentExecutors as Record<string, unknown>)) {
        const trimmedKey = key.trim();
        if (!trimmedKey) errors.push('agentExecutors keys must not be empty');
        if (typeof rawExecutor !== 'object' || rawExecutor === null || Array.isArray(rawExecutor)) {
          errors.push(`agentExecutors.${key} must be an object`);
          continue;
        }
        const executor = rawExecutor as Record<string, unknown>;
        if (!executor.command || typeof executor.command !== 'string') {
          errors.push(`agentExecutors.${key}.command is required and must be a string`);
        }
        if (executor.verifyCommand !== undefined && typeof executor.verifyCommand !== 'string') {
          errors.push(`agentExecutors.${key}.verifyCommand must be a string`);
        }
        if (executor.verifyTimeoutSeconds !== undefined && !isPositiveNumber(executor.verifyTimeoutSeconds)) {
          errors.push(`agentExecutors.${key}.verifyTimeoutSeconds must be a positive number`);
        }
        for (const limitKey of ['timeoutSeconds', 'graceSeconds', 'maxOutputBytes'] as const) {
          if (executor[limitKey] !== undefined && !isPositiveNumber(executor[limitKey])) {
            errors.push(`agentExecutors.${key}.${limitKey} must be a positive number`);
          }
        }
        if (typeof executor.timeoutSeconds === 'number' && executor.timeoutSeconds >= LEASE_TTL_SECONDS) {
          errors.push(`agentExecutors.${key}.timeoutSeconds must be less than LEASE_TTL_SECONDS (${LEASE_TTL_SECONDS})`);
        }
        if (
          typeof executor.verifyTimeoutSeconds === 'number' &&
          executor.verifyTimeoutSeconds >= LEASE_TTL_SECONDS
        ) {
          errors.push(`agentExecutors.${key}.verifyTimeoutSeconds must be less than LEASE_TTL_SECONDS (${LEASE_TTL_SECONDS})`);
        }
        if (trimmedKey && typeof executor.command === 'string') {
          agentExecutors[trimmedKey] = {
            command: executor.command,
            timeoutSeconds: typeof executor.timeoutSeconds === 'number' ? executor.timeoutSeconds : undefined,
            graceSeconds: typeof executor.graceSeconds === 'number' ? executor.graceSeconds : undefined,
            maxOutputBytes: typeof executor.maxOutputBytes === 'number' ? executor.maxOutputBytes : undefined,
            verifyCommand: typeof executor.verifyCommand === 'string' ? executor.verifyCommand : undefined,
            verifyTimeoutSeconds: typeof executor.verifyTimeoutSeconds === 'number'
              ? executor.verifyTimeoutSeconds
              : undefined,
          };
        }
      }
    }
  }

  let verificationAttestation: RunnerConfig['verificationAttestation'];
  if (obj.verificationAttestation !== undefined) {
    if (
      typeof obj.verificationAttestation !== 'object' ||
      obj.verificationAttestation === null ||
      Array.isArray(obj.verificationAttestation)
    ) {
      errors.push('verificationAttestation must be an object');
    } else {
      const attestation = obj.verificationAttestation as Record<string, unknown>;
      const keyId = optionalTrimmedString(attestation['keyId']);
      const secret = optionalTrimmedString(attestation['secret']);
      if (!keyId) errors.push('verificationAttestation.keyId is required and must be a string');
      if (!secret) errors.push('verificationAttestation.secret is required and must be a string');
      if (keyId && secret) verificationAttestation = { keyId, secret };
    }
  }

  let gitConfig: Record<string, unknown> = {};
  if (obj.git !== undefined) {
    if (typeof obj.git !== 'object' || obj.git === null || Array.isArray(obj.git)) {
      errors.push('git must be an object');
    } else {
      gitConfig = obj.git as Record<string, unknown>;
      validateGitConfig(errors, gitConfig, 'git');
    }
  }

  if (obj.repos !== undefined) {
    errors.push('repos[] is not supported in Phase 0; configure top-level repo/worktrees/git instead');
  }

  if (obj.defaultRepo !== undefined) {
    errors.push('defaultRepo is not supported in Phase 0; the runner always uses the single configured repo');
  }

  if (!topLevelRepoPath) {
    errors.push('repo is required and must be a string');
  }

  if (!topLevelWorktrees) {
    errors.push('worktrees is required and must be a string');
  }

  if (errors.length > 0) {
    throw new Error(`Invalid runner config:\n${errors.join('\n')}`);
  }

  // Apply AGENTBOARD_TOKEN override
  const token: string =
    process.env.AGENTBOARD_TOKEN ??
    (typeof obj.token === 'string' ? obj.token : '');

  if (!token) {
    throw new Error('token is required (set in runner.yaml or AGENTBOARD_TOKEN env)');
  }

  const workflows: Record<string, WorkflowConfig> = {};
  for (const [name, cfg] of Object.entries(obj.workflows as Record<string, unknown>)) {
    const wfCfg = cfg as Record<string, unknown>;
    workflows[name] = {
      command: wfCfg.command as string,
      mutationPolicy: parseMutationPolicy(wfCfg.mutationPolicy, name),
      timeoutSeconds: typeof wfCfg.timeoutSeconds === 'number' ? wfCfg.timeoutSeconds : undefined,
      graceSeconds: typeof wfCfg.graceSeconds === 'number' ? wfCfg.graceSeconds : undefined,
      maxOutputBytes: typeof wfCfg.maxOutputBytes === 'number' ? wfCfg.maxOutputBytes : undefined,
      verifyCommand: typeof wfCfg.verifyCommand === 'string' ? wfCfg.verifyCommand : undefined,
      verifyTimeoutSeconds: typeof wfCfg.verifyTimeoutSeconds === 'number' ? wfCfg.verifyTimeoutSeconds : undefined,
    };
  }

  return {
    url: obj.url as string,
    token,
    worker: obj.worker as string,
    project: runnerProject,
    repo: topLevelRepoPath ?? '',
    worktrees: topLevelWorktrees ?? '',
    poll_interval_seconds:
      typeof obj.poll_interval_seconds === 'number' ? obj.poll_interval_seconds : 5,
    max_parallel: typeof obj.max_parallel === 'number' ? obj.max_parallel : 1,
    timeoutSeconds: typeof obj.timeoutSeconds === 'number' ? obj.timeoutSeconds : 3600,
    graceSeconds: typeof obj.graceSeconds === 'number' ? obj.graceSeconds : 10,
    maxOutputBytes: typeof obj.maxOutputBytes === 'number' ? obj.maxOutputBytes : 5_000_000,
    workflows,
    autoClaim,
    agentExecutors,
    verificationAttestation,
    git: defaultGitConfig(gitConfig),
  };
}

export function configuredRunnerRepo(config: RunnerConfig): RunnerRepoConfig {
  return {
    key: DEFAULT_RUNNER_REPO_KEY,
    path: config.repo,
    worktrees: config.worktrees,
    git: config.git,
  };
}

function agentExecutorKeyFromSnapshot(snapshot: unknown): string | undefined {
  const profile = asRecord(snapshot);
  return optionalTrimmedString(profile['executorKey']) ??
    optionalTrimmedString(profile['executor_key']);
}

export function resolveWorkflowExecution(
  config: RunnerConfig,
  workflowCfg: WorkflowConfig,
  agentProfileSnapshot: unknown,
): WorkflowExecutionConfig {
  const agentExecutorKey = agentExecutorKeyFromSnapshot(agentProfileSnapshot);
  const executorCfg = agentExecutorKey ? config.agentExecutors?.[agentExecutorKey] : undefined;
  if (!agentExecutorKey || !executorCfg) {
    return {
      ...workflowCfg,
      commandSource: 'workflow',
    };
  }

  const resolved: WorkflowExecutionConfig = {
    ...workflowCfg,
    command: executorCfg.command,
    commandSource: 'agent_executor',
    agentExecutorKey,
  };
  if (executorCfg.timeoutSeconds !== undefined) resolved.timeoutSeconds = executorCfg.timeoutSeconds;
  if (executorCfg.graceSeconds !== undefined) resolved.graceSeconds = executorCfg.graceSeconds;
  if (executorCfg.maxOutputBytes !== undefined) resolved.maxOutputBytes = executorCfg.maxOutputBytes;
  if (executorCfg.verifyCommand !== undefined) resolved.verifyCommand = executorCfg.verifyCommand;
  if (executorCfg.verifyTimeoutSeconds !== undefined) resolved.verifyTimeoutSeconds = executorCfg.verifyTimeoutSeconds;
  return resolved;
}
