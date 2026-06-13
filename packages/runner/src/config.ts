import { readFileSync } from 'node:fs';
import { parse as parseYaml } from 'yaml';

export interface WorkflowConfig {
  command: string;
}

export interface RunnerConfig {
  url: string;
  token: string;
  worker: string;
  repo: string;
  worktrees: string;
  poll_interval_seconds: number;
  max_parallel: number;
  workflows: Record<string, WorkflowConfig>;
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

  if (!obj.repo || typeof obj.repo !== 'string') {
    errors.push('repo is required and must be a string');
  }

  if (!obj.worktrees || typeof obj.worktrees !== 'string') {
    errors.push('worktrees is required and must be a string');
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
      }
    }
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

  return {
    url: obj.url as string,
    token,
    worker: obj.worker as string,
    repo: obj.repo as string,
    worktrees: obj.worktrees as string,
    poll_interval_seconds:
      typeof obj.poll_interval_seconds === 'number' ? obj.poll_interval_seconds : 5,
    max_parallel: typeof obj.max_parallel === 'number' ? obj.max_parallel : 1,
    workflows: obj.workflows as Record<string, WorkflowConfig>,
  };
}
