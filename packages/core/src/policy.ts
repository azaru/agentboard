/**
 * Trigger policy — internal, called within the same transaction as the mutation.
 * Not exported from the package.
 */
import type pg from 'pg';
import type { Task } from './types.js';
import { appendEvent } from './events.js';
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

type ClarificationResumeComment = {
  id?: string;
  eventId: string;
  author: string;
  body: string;
  externalId?: string | null;
};

function isAutomatedCommentAuthor(author: string): boolean {
  const normalized = author.trim().toLowerCase();
  return normalized === '' ||
    normalized === 'system' ||
    normalized === 'runner' ||
    normalized === 'adapter' ||
    normalized === 'bot' ||
    normalized.endsWith('[bot]') ||
    normalized.startsWith('worker') ||
    normalized.startsWith('runner-') ||
    normalized.endsWith('-adapter') ||
    normalized.endsWith('-worker');
}

function isAgentBoardEcho(body: string): boolean {
  return body.trimStart().toLowerCase().startsWith('[agentboard]');
}

function clarificationThreadId(task: Task, workflow: string): string {
  return `${task.id}:${workflow}`;
}

/**
 * Called after comment.added on a task.
 * If the task's latest run is waiting_on_human and the comment looks like an
 * external/human answer, creates one resume run for that waiting run.
 */
export async function maybeResumeClarificationFromComment(
  tx: pg.PoolClient,
  task: Task,
  comment: ClarificationResumeComment
): Promise<void> {
  if (isAutomatedCommentAuthor(comment.author)) return;
  if (isAgentBoardEcho(comment.body)) return;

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
  const threadId = clarificationThreadId(task, workflow);
  const inFlightResume = await tx.query<{ id: string }>(
    `SELECT id FROM runs
     WHERE task_id = $1
       AND status IN ('pending', 'running')
       AND workflow_config->>'resume_from' = $2
     LIMIT 1`,
    [task.id, latestRun.id],
  );
  if (inFlightResume.rows.length > 0) return;

  const dedupKey = `${task.id}:${latestRun.id}:${workflow}:resume`;
  const workflowConfig = {
    ...(latestRun.workflow_config ?? {}),
    resume_from: latestRun.id,
    clarification_thread_id: threadId,
  };

  const resumeRun = await createPendingRun(tx, {
    task,
    workflow,
    workflowConfig,
    dedupKey,
    actor: 'system',
    agentProfile: {
      profileId: latestRun.agent_profile_id,
      snapshot: latestRun.agent_profile_snapshot ?? {},
    },
    eventPayload: {
      resumeFrom: latestRun.id,
      threadId,
      commentEventId: comment.eventId,
      commentId: comment.id ?? null,
      commentExternalId: comment.externalId ?? null,
      commentAuthor: comment.author,
      correlation: {
        type: comment.externalId ? 'external_comment' : 'comment',
        reason: 'human_comment_on_waiting_run',
      },
    },
  });
  if (resumeRun) {
    await appendEvent(tx, {
      type: 'clarification.question_answered',
      projectId: task.projectId,
      taskId: task.id,
      runId: resumeRun.id,
      actor: comment.author,
      payload: {
        threadId,
        answeredCommentId: comment.id ?? comment.eventId,
        answeredCommentEventId: comment.eventId,
        answeredCommentExternalId: comment.externalId ?? null,
        resumeRunId: resumeRun.id,
      },
    });
  }
}
