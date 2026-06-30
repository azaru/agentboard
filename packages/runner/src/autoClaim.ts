import type { ApiClient, ProjectTaskDetail } from './api.js';
import { LEASE_TTL_SECONDS, type RunnerConfig } from './config.js';

type AutoClaimApi = Pick<
  ApiClient,
  'claimNextProjectTask' | 'createProjectTaskRun' | 'releaseProjectTask'
>;

async function releaseAutoClaimBestEffort(
  api: AutoClaimApi,
  input: { projectId: string; taskKey: string; worker: string },
): Promise<void> {
  try {
    await api.releaseProjectTask(input.projectId, input.taskKey, input.worker);
  } catch (err) {
    console.error(`[runner] Failed to release auto-claimed task ${input.taskKey}:`, err);
  }
}

export async function maybeAutoClaimTask(
  api: AutoClaimApi,
  config: RunnerConfig,
): Promise<ProjectTaskDetail | null> {
  if (!config.autoClaim?.enabled) return null;

  const claimed = await api.claimNextProjectTask(config.autoClaim.project, {
    state: config.autoClaim.state,
    worker: config.worker,
    ttlSeconds: LEASE_TTL_SECONDS,
    source: 'daemon',
    metadataFilter: config.autoClaim.requireAutoImplement
      ? { automation: { autoImplement: true } }
      : undefined,
  });
  if (!claimed) return null;

  try {
    await api.createProjectTaskRun(claimed.projectId, claimed.key, {
      workflow: config.autoClaim.workflow,
      agentProfile: config.autoClaim.agentProfile,
    });
    return claimed;
  } catch (err) {
    await releaseAutoClaimBestEffort(api, {
      projectId: claimed.projectId,
      taskKey: claimed.key,
      worker: config.worker,
    });
    throw err;
  }
}
