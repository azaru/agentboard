import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { Command } from 'commander';
import { loadConfig, type RunnerConfig, type WorkflowConfig } from '@agentboard/runner/config';
import { runVerification, signVerificationResult } from '@agentboard/runner/verify';
import type { RunVerificationResult } from '@agentboard/api-client';
import {
  apiClient,
  CliError,
  printError,
  getExitCode,
  requireProject,
  type Config,
} from '../client.js';
import { ERROR_CODE_MAP, VERIFICATION_FAILED_EXIT_CODE } from '../exitCode.js';
import { writeJson } from '../json.js';

const execFileAsync = promisify(execFile);

export function registerVerify(program: Command, getConfig: () => Config): void {
  program
    .command('verify <key>')
    .description('Run and report attended verification for a task')
    .option('--workflow <name>', 'Workflow name')
    .option('--config <path>', 'Runner config path', './runner.yaml')
    .option('--json', 'Machine-readable JSON output')
    .action(async (key: string, opts: { workflow?: string; config: string; json?: boolean }) => {
      const baseConfig = getConfig();
      const config = { ...baseConfig, json: baseConfig.json || opts.json === true };
      try {
        const runnerConfig = loadConfig(resolve(opts.config));
        const { name, workflow } = selectWorkflow(runnerConfig, opts.workflow);
        const project = requireProject(config);
        const branch = await requireReportableAgentboardBranch(process.cwd(), key);
        const selectedRepoKey = readSelectedRepoKey(process.cwd()) ?? selectedRepoKeyForWorkflow(runnerConfig, name, workflow);
        const verification = await runVerification({
          verifyCommand: workflow.verifyCommand,
          verifyTimeoutMs: (
            workflow.verifyTimeoutSeconds ??
            workflow.timeoutSeconds ??
            runnerConfig.timeoutSeconds
          ) * 1000,
          graceMs: runnerConfig.graceSeconds * 1000,
          maxOutputBytes: runnerConfig.maxOutputBytes,
          cwd: process.cwd(),
          env: {
            ...process.env as Record<string, string>,
            AGENTBOARD_URL: config.url,
            ...(config.token ? { AGENTBOARD_TOKEN: config.token } : {}),
            AGENTBOARD_PROJECT: project,
            AGENTBOARD_WORKER: config.worker,
          },
          contextDir: join(process.cwd(), '.agentboard', 'context'),
          selectedRepoKey,
          repos: runnerConfig.repos?.map(repo => ({ key: repo.key })) ?? (selectedRepoKey ? [{ key: selectedRepoKey }] : undefined),
        });

        if (verification === undefined) {
          printNoVerification(config, key, name);
          process.exitCode = ERROR_CODE_MAP['bad_request'];
          return;
        }

        const signedVerification = signVerificationResult(verification, runnerConfig.verificationAttestation);

        await apiClient(config).reportTaskVerification(project, key, {
          verification: signedVerification,
          reportedBy: config.worker,
          branch,
        });
        printVerification(config, key, name, signedVerification);
        process.exitCode = signedVerification.passed ? 0 : VERIFICATION_FAILED_EXIT_CODE;
      } catch (err) {
        printError(config, err);
        process.exitCode = getExitCode(err);
      }
    });
}

function readSelectedRepoKey(cwd: string): string | undefined {
  try {
    const raw = readFileSync(join(cwd, '.agentboard', 'run.json'), 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
    const selectedRepo = (parsed as Record<string, unknown>)['selected_repo'];
    if (!selectedRepo || typeof selectedRepo !== 'object' || Array.isArray(selectedRepo)) return undefined;
    const key = (selectedRepo as Record<string, unknown>)['key'];
    return typeof key === 'string' && key.trim() ? key.trim() : undefined;
  } catch {
    return undefined;
  }
}

function selectedRepoKeyForWorkflow(config: RunnerConfig, workflowName: string, workflow: WorkflowConfig): string | undefined {
  return workflow.repo ??
    config.repos?.find(repo => repo.workflows.includes(workflowName))?.key ??
    config.defaultRepo ??
    (config.repos ? undefined : 'default');
}

async function currentGitBranch(cwd: string): Promise<string | undefined> {
  try {
    const { stdout } = await execFileAsync('git', ['branch', '--show-current'], { cwd });
    const branch = stdout.trim();
    return branch || undefined;
  } catch {
    return undefined;
  }
}

const AGENTBOARD_BRANCH_RE = /^agentboard\/(?<taskKey>.+)-(?<runIdPrefix>[0-9a-f]{8})$/;

async function requireReportableAgentboardBranch(cwd: string, taskKey: string): Promise<string> {
  const branch = await currentGitBranch(cwd);
  if (!branch) {
    throw invalidVerifyBranchError(
      `agentboard verify must run from an AgentBoard git branch for task '${taskKey}'. ` +
      `Checkout a branch named agentboard/${taskKey}-<8-hex-run-prefix> before running verify.`,
    );
  }

  const match = AGENTBOARD_BRANCH_RE.exec(branch);
  if (!match?.groups?.['taskKey'] || !match.groups['runIdPrefix']) {
    throw invalidVerifyBranchError(
      `Current branch '${branch}' cannot be reported as attended verification for task '${taskKey}'. ` +
      `Expected branch pattern: agentboard/${taskKey}-<8-hex-run-prefix>.`,
    );
  }

  const branchTaskKey = match.groups['taskKey'];
  if (branchTaskKey !== taskKey) {
    throw invalidVerifyBranchError(
      `Current branch '${branch}' belongs to task '${branchTaskKey}', but verify was run for task '${taskKey}'. ` +
      `Run agentboard verify ${branchTaskKey} or checkout agentboard/${taskKey}-<8-hex-run-prefix>.`,
    );
  }

  return branch;
}

function invalidVerifyBranchError(message: string): CliError {
  return new CliError({ code: 'bad_request', message }, ERROR_CODE_MAP['bad_request']);
}

function selectWorkflow(
  config: RunnerConfig,
  requested: string | undefined,
): { name: string; workflow: WorkflowConfig } {
  if (requested) {
    const workflow = config.workflows[requested];
    if (!workflow) throw new Error(`Workflow '${requested}' not found in runner config`);
    return { name: requested, workflow };
  }

  const entries = Object.entries(config.workflows);
  if (entries.length === 1) {
    const [name, workflow] = entries[0]!;
    return { name, workflow };
  }
  throw new Error('--workflow is required when runner config has multiple workflows');
}

function printNoVerification(config: Config, key: string, workflow: string): void {
  const message =
    `No verification configured for workflow '${workflow}'. Add verifyCommand to runner.yaml or ` +
    'provide .agentboard/context/acceptance.json with command criteria.';
  if (config.json) {
    writeJson({
      command: 'verify',
      taskKey: key,
      workflow,
      verification: null,
      message,
    });
  } else {
    process.stdout.write(message + '\n');
  }
}

function printVerification(
  config: Config,
  key: string,
  workflow: string,
  verification: RunVerificationResult,
): void {
  if (config.json) {
    writeJson({
      command: 'verify',
      taskKey: key,
      workflow,
      verification,
    });
    return;
  }

  const status = verification.passed ? 'passed' : 'failed';
  const parts = [
    `verification ${status}`,
    `task: ${key}`,
    `workflow: ${workflow}`,
    verification.command ? `command: ${verification.command}` : undefined,
    verification.exitCode !== undefined ? `exitCode: ${verification.exitCode}` : undefined,
    verification.checks ? `checks: ${verification.checks.length}` : undefined,
  ].filter(Boolean);
  process.stdout.write(parts.join('\n') + '\n');
}
