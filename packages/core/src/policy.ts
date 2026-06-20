/**
 * Trigger policy — internal, called within the same transaction as the mutation.
 * Not exported from the package.
 */
import type pg from 'pg';
import type { Task } from './types.js';
import { appendEvent } from './events.js';
import { resolveAgentProfileForTask } from './agentProfiles.js';

/**
 * Called after a task enters a new state.
 * If the state has onEnter.runWorkflow, inserts a pending run with dedup key.
 * Unique-violation (dedup hit) → swallow and return null.
 *
 * Config is stored in DB as camelCase (BoardConfig format).
 */
export async function onStateEntered(
  tx: pg.PoolClient,
  task: Task,
  stateChangedEventId: string
): Promise<void> {
  // Load board config to check onEnter (stored as camelCase)
  const boardRes = await tx.query<{
    config: {
      states?: Record<string, {
        onEnter?: {
          runWorkflow?: string;
          agentProfile?: string;
          workflowConfig?: Record<string, unknown>;
        }
      }>
    }
  }>(
    'SELECT config FROM boards WHERE id = $1',
    [task.boardId]
  );
  if (boardRes.rows.length === 0) return;

  const config = boardRes.rows[0]!.config;
  const stateConfig = config.states?.[task.state];
  if (!stateConfig?.onEnter?.runWorkflow) return;

  const workflow = stateConfig.onEnter.runWorkflow;
  const agentProfileKey = stateConfig.onEnter.agentProfile;
  const workflowConfig = stateConfig.onEnter.workflowConfig ?? {};
  const dedupKey = `${task.id}:${stateChangedEventId}:${workflow}`;
  const agentProfile = await resolveAgentProfileForTask(tx, task.id, workflow, agentProfileKey);

  try {
    const runRes = await tx.query<{ id: string }>(
      `INSERT INTO runs (
         task_id, workflow, dedup_key, status, workflow_config, agent_profile_id, agent_profile_snapshot
       )
       VALUES ($1, $2, $3, 'pending', $4, $5, $6)
       RETURNING id`,
      [
        task.id,
        workflow,
        dedupKey,
        JSON.stringify(workflowConfig),
        agentProfile.profileId,
        JSON.stringify(agentProfile.snapshot),
      ]
    );
    const runId = runRes.rows[0]!.id;

    await appendEvent(tx, {
      type: 'run.created',
      boardId: task.boardId,
      taskId: task.id,
      runId,
      actor: 'system',
      payload: {
        workflow,
        dedupKey,
        agentProfile: agentProfile.snapshot.key,
        capability: agentProfile.snapshot.capability,
      },
    });
  } catch (err: unknown) {
    // Unique violation on dedup_key = duplicate delivery — swallow
    if (isUniqueViolation(err)) return;
    throw err;
  }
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

  try {
    const newRunRes = await tx.query<{ id: string }>(
      `INSERT INTO runs (
         task_id, workflow, dedup_key, status, workflow_config, agent_profile_id, agent_profile_snapshot
       )
       VALUES ($1, $2, $3, 'pending', $4, $5, $6)
       RETURNING id`,
      [
        task.id,
        workflow,
        dedupKey,
        JSON.stringify(workflowConfig),
        latestRun.agent_profile_id,
        JSON.stringify(latestRun.agent_profile_snapshot ?? {}),
      ]
    );
    const newRunId = newRunRes.rows[0]!.id;

    await appendEvent(tx, {
      type: 'run.created',
      boardId: task.boardId,
      taskId: task.id,
      runId: newRunId,
      actor: 'system',
      payload: {
        workflow,
        dedupKey,
        resumeFrom: latestRun.id,
        agentProfile: latestRun.agent_profile_snapshot?.['key'],
        capability: latestRun.agent_profile_snapshot?.['capability'],
      },
    });
  } catch (err: unknown) {
    if (isUniqueViolation(err)) return;
    throw err;
  }
}

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code: string }).code === '23505'
  );
}
