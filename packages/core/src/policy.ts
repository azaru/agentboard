/**
 * Trigger policy — internal, called within the same transaction as the mutation.
 * Not exported from the package.
 */
import type pg from 'pg';
import type { Task } from './types.js';
import { createPendingRun } from './runs.js';

/**
 * Called after a task enters a new state.
 * If the state has onEnter.runWorkflow, inserts a pending run with dedup key.
 * Unique-violation (dedup hit) → swallow and return null.
 *
 * Config is stored in DB as camelCase (WorkflowConfig format).
 */
export async function onStateEntered(
  tx: pg.PoolClient,
  task: Task,
  stateChangedEventId: string
): Promise<void> {
  // Load workflow config to check onEnter (stored as camelCase)
  const workflowRes = await tx.query<{
    config: {
      states?: Record<string, {
        onEnter?: {
          runWorkflow?: string;
          agentProfile?: string;
          agentProfileRouting?: unknown;
          workflowConfig?: Record<string, unknown>;
        }
      }>
    }
  }>(
    'SELECT config FROM project_workflow WHERE project_id = $1',
    [task.projectId]
  );
  if (workflowRes.rows.length === 0) return;

  const config = workflowRes.rows[0]!.config;
  const stateConfig = config.states?.[task.state];
  if (!stateConfig?.onEnter?.runWorkflow) return;

  const workflow = stateConfig.onEnter.runWorkflow;
  const workflowConfig = stateConfig.onEnter.workflowConfig ?? {};
  const dedupKey = `${task.id}:${stateChangedEventId}:${workflow}`;

  await createPendingRun(tx, {
    task,
    workflow,
    workflowConfig,
    agentProfileFallbackKey: stateConfig.onEnter.agentProfile,
    dedupKey,
    actor: 'system',
  });
}

/**
 * Called after comment.added on a task.
 * If the task's latest run is waiting_on_human → resume with a new run.
 */
export async function onCommentAdded(
  tx: pg.PoolClient,
  task: Task,
  commentEventId: string
): Promise<void> {
  // Find latest run for this task
  const runRes = await tx.query<{
    id: string;
    workflow: string;
    status: string;
    workflow_config: Record<string, unknown>;
    agent_profile_id: string | null;
    agent_profile_snapshot: Record<string, unknown>;
  }>(
    `SELECT id, workflow, status, workflow_config, agent_profile_id, agent_profile_snapshot FROM runs
     WHERE task_id = $1
     ORDER BY created_at DESC
     LIMIT 1`,
    [task.id]
  );

  if (runRes.rows.length === 0) return;
  const latestRun = runRes.rows[0]!;
  if (latestRun.status !== 'waiting_on_human') return;

  const workflow = latestRun.workflow;
  const dedupKey = `${task.id}:${commentEventId}:${workflow}`;
  const workflowConfig = { ...(latestRun.workflow_config ?? {}), resume_from: latestRun.id };

  await createPendingRun(tx, {
    task,
    workflow,
    workflowConfig,
    dedupKey,
    actor: 'system',
    agentProfile: {
      profileId: latestRun.agent_profile_id,
      snapshot: latestRun.agent_profile_snapshot ?? {},
    },
    eventPayload: { resumeFrom: latestRun.id },
  });
}
