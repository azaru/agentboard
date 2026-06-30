import { type ApiClient, type PendingRun } from './api.js';
import { LEASE_TTL_SECONDS, type RunnerConfig } from './config.js';
import { maybeAutoClaimTask } from './autoClaim.js';
import { executeRun } from './run.js';

export interface RunnerLoopState {
  running: number;
  stopping: boolean;
  activeRuns: Map<string, AbortController>;
}

type RunnerApi = Pick<
  ApiClient,
  | 'claimNextProjectTask'
  | 'claimProjectTask'
  | 'createProjectTaskRun'
  | 'finishRun'
  | 'listPendingRuns'
  | 'releaseProjectTask'
  | 'startRun'
>;

type RunExecutor = (
  api: ApiClient,
  config: RunnerConfig,
  run: PendingRun,
  signal: AbortSignal,
) => Promise<void>;

function supportsWorkflow(config: RunnerConfig, run: PendingRun): boolean {
  return Boolean(config.workflows[run.workflow]);
}

async function failMissingProjectId(api: RunnerApi, runId: string, worker: string): Promise<void> {
  await api.finishRun(runId, {
    worker,
    status: 'failed',
    error: 'run task is missing projectId',
  });
}

async function startPendingRun(
  api: RunnerApi,
  config: RunnerConfig,
  run: PendingRun,
  state: RunnerLoopState,
  runExecutor: RunExecutor,
): Promise<void> {
  if (!supportsWorkflow(config, run)) return;

  const { started } = await api.startRun(run.id, config.worker);
  if (!started) return;

  if (!run.task.projectId) {
    await failMissingProjectId(api, run.id, config.worker);
    return;
  }

  try {
    await api.claimProjectTask(
      run.task.projectId,
      run.task.key,
      config.worker,
      LEASE_TTL_SECONDS,
      'daemon',
    );
  } catch (err) {
    console.error(`[runner] Failed to claim task ${run.task.key}:`, err);
    await api.finishRun(run.id, {
      worker: config.worker,
      status: 'failed',
      error: 'lease claim failed',
    });
    return;
  }

  state.running += 1;
  const controller = new AbortController();
  state.activeRuns.set(run.id, controller);
  void runExecutor(api as ApiClient, config, run, controller.signal).finally(() => {
    state.activeRuns.delete(run.id);
    state.running -= 1;
  });
}

export async function pollRunnerOnce(
  api: RunnerApi,
  config: RunnerConfig,
  state: RunnerLoopState,
  runExecutor: RunExecutor = executeRun,
): Promise<void> {
  if (state.stopping || state.running >= config.max_parallel) return;

  const pending = await api.listPendingRuns();
  for (const run of pending) {
    if (state.stopping || state.running >= config.max_parallel) break;
    await startPendingRun(api, config, run, state, runExecutor);
  }

  if (!state.stopping && state.running < config.max_parallel) {
    await maybeAutoClaimTask(api, config);
  }
}
