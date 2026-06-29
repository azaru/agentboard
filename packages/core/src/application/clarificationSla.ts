import type pg from 'pg';
import type { CapabilityAdapter } from '../adapters.js';
import type { ClarifySlaConfig, WorkflowConfig } from '../config.js';
import { addComment } from '../comments.js';
import { withTransaction } from '../db.js';
import { appendEvent } from '../events.js';
import { getProjectTask } from '../tasks.js';
import type { CommentMirrorJob, Db } from '../types.js';
import { enqueueCommentMirrorJobsForComment } from './commentMirroring.js';

export type ClarificationSlaStatus = 'open' | 'warning' | 'escalated';

export interface ClarificationSlaItem {
  projectId: string;
  taskId: string;
  taskKey: string;
  taskTitle: string;
  state: string;
  threadId: string;
  openedRunId: string | null;
  runId: string | null;
  workflow: string | null;
  question: string | null;
  audience: string | null;
  requiredRole: string | null;
  expectedOwner: string;
  openedAt: string;
  ageSeconds: number;
  warnAfterSeconds: number | null;
  escalateAfterSeconds: number | null;
  warnAt: string | null;
  escalateAt: string | null;
  status: ClarificationSlaStatus;
  notifyComment: boolean;
  notifyMessage: string | null;
}

export interface ClarificationSlaSweepResult {
  scanned: number;
  breached: number;
  commentsCreated: number;
  mirrorJobs: CommentMirrorJob[];
}

type OpenClarificationRow = {
  project_id: string;
  task_id: string;
  task_key: string;
  task_title: string;
  task_state: string;
  run_id: string | null;
  occurred_at: Date;
  payload: Record<string, unknown>;
  workflow_config: WorkflowConfig;
};

const DURATION_PATTERN = /^(\d+)\s*(ms|s|m|h|d)$/;

export function clarifySlaDurationSeconds(value: string | number | undefined): number | null {
  if (value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? Math.ceil(value) : null;
  const match = value.trim().match(DURATION_PATTERN);
  if (!match) return null;
  const amount = Number.parseInt(match[1]!, 10);
  const unit = match[2]!;
  const multiplier = unit === 'ms' ? 0.001 : unit === 's' ? 1 : unit === 'm' ? 60 : unit === 'h' ? 3600 : 86400;
  return Math.ceil(amount * multiplier);
}

export async function listProjectClarificationSlaItems(
  db: Db,
  input: { projectId: string; now?: Date; limit?: number },
): Promise<ClarificationSlaItem[]> {
  return listOpenClarificationSlaItems(db, {
    projectId: input.projectId,
    now: input.now,
    limit: input.limit,
  });
}

export async function processClarificationSlaBreaches(
  db: pg.Pool,
  input: {
    now?: Date;
    limit?: number;
    commentAdapters: CapabilityAdapter[];
  },
): Promise<ClarificationSlaSweepResult> {
  const now = input.now ?? new Date();
  const items = await listOpenClarificationSlaItems(db, { now, limit: input.limit });
  const result: ClarificationSlaSweepResult = {
    scanned: items.length,
    breached: 0,
    commentsCreated: 0,
    mirrorJobs: [],
  };

  for (const item of items) {
    if (item.escalateAfterSeconds === null || item.ageSeconds < item.escalateAfterSeconds) continue;
    const processed = await withTransaction(db, (tx) => processSlaBreachForItem(tx, {
      item,
      now,
      commentAdapters: input.commentAdapters,
    }));
    if (!processed) continue;
    result.breached += 1;
    result.commentsCreated += processed.commentCreated ? 1 : 0;
    result.mirrorJobs.push(...processed.mirrorJobs);
  }

  return result;
}

async function listOpenClarificationSlaItems(
  db: Db,
  input: { projectId?: string; now?: Date; limit?: number },
): Promise<ClarificationSlaItem[]> {
  const now = input.now ?? new Date();
  const res = await db.query<OpenClarificationRow>(
    `SELECT e.project_id::text AS project_id,
            t.id::text AS task_id,
            t.key AS task_key,
            t.title AS task_title,
            t.state AS task_state,
            e.run_id::text AS run_id,
            e.occurred_at,
            e.payload,
            pw.config AS workflow_config
     FROM events e
     JOIN tasks t ON t.id = e.task_id
     JOIN project_workflow pw ON pw.project_id = t.project_id
     WHERE e.type = 'clarification.question_opened'
       AND t.external_deleted_at IS NULL
       AND ($1::text IS NULL OR e.project_id::text = $1)
       AND NOT EXISTS (
         SELECT 1
         FROM events answered
         WHERE answered.project_id = e.project_id
           AND answered.task_id = e.task_id
           AND answered.type = 'clarification.question_answered'
           AND answered.payload->>'threadId' = e.payload->>'threadId'
           AND answered.occurred_at >= e.occurred_at
       )
     ORDER BY e.occurred_at ASC
     LIMIT $2`,
    [input.projectId ?? null, input.limit ?? 100],
  );

  return res.rows.map(row => rowToSlaItem(row, now));
}

function rowToSlaItem(row: OpenClarificationRow, now: Date): ClarificationSlaItem {
  const stateConfig = row.workflow_config.states?.[row.task_state];
  const sla = stateConfig?.clarifySla;
  const warnAfterSeconds = clarifySlaDurationSeconds(sla?.warnAfter);
  const escalateAfterSeconds = clarifySlaDurationSeconds(sla?.escalateAfter);
  const ageSeconds = Math.max(0, Math.floor((now.getTime() - row.occurred_at.getTime()) / 1000));
  const status: ClarificationSlaStatus = escalateAfterSeconds !== null && ageSeconds >= escalateAfterSeconds
    ? 'escalated'
    : warnAfterSeconds !== null && ageSeconds >= warnAfterSeconds
      ? 'warning'
      : 'open';
  const audience = stringPayload(row.payload, 'audience');
  const requiredRole = stringPayload(row.payload, 'requiredRole');
  const notify = clarifySlaNotify(sla);

  return {
    projectId: row.project_id,
    taskId: row.task_id,
    taskKey: row.task_key,
    taskTitle: row.task_title,
    state: row.task_state,
    threadId: stringPayload(row.payload, 'threadId') ?? `${row.task_id}:clarify`,
    openedRunId: stringPayload(row.payload, 'runId') ?? row.run_id,
    runId: row.run_id,
    workflow: stringPayload(row.payload, 'workflow'),
    question: stringPayload(row.payload, 'question'),
    audience,
    requiredRole,
    expectedOwner: requiredRole ?? audience ?? 'human',
    openedAt: row.occurred_at.toISOString(),
    ageSeconds,
    warnAfterSeconds,
    escalateAfterSeconds,
    warnAt: warnAfterSeconds === null ? null : new Date(row.occurred_at.getTime() + warnAfterSeconds * 1000).toISOString(),
    escalateAt: escalateAfterSeconds === null ? null : new Date(row.occurred_at.getTime() + escalateAfterSeconds * 1000).toISOString(),
    status,
    notifyComment: notify.comment,
    notifyMessage: notify.message ?? null,
  };
}

async function processSlaBreachForItem(
  tx: pg.PoolClient,
  input: {
    item: ClarificationSlaItem;
    now: Date;
    commentAdapters: CapabilityAdapter[];
  },
): Promise<{ commentCreated: boolean; mirrorJobs: CommentMirrorJob[] } | null> {
  const { item } = input;
  const existing = await tx.query<{ id: string }>(
    `SELECT id
     FROM events
     WHERE project_id::text = $1
       AND task_id::text = $2
       AND type = 'clarification.sla_breached'
       AND payload->>'openedRunId' = $3
       AND payload->>'threshold' = 'escalate'
     LIMIT 1`,
    [item.projectId, item.taskId, item.openedRunId ?? item.threadId],
  );
  if (existing.rows.length > 0) return null;

  const body = item.notifyMessage ?? defaultSlaComment(item);
  let commentId: string | null = null;
  const mirrorJobs: CommentMirrorJob[] = [];

  if (item.notifyComment) {
    const task = await getProjectTask(tx, { projectId: item.projectId, taskKey: item.taskKey });
    if (!task) return null;
    const comment = await addComment(tx, { projectId: item.projectId, taskKey: item.taskKey }, {
      author: 'system',
      body,
      externalId: `agentboard:clarification-sla:${item.openedRunId ?? item.threadId}:escalate`,
    });
    if (!comment) return null;
    commentId = comment.id;
    mirrorJobs.push(...await enqueueCommentMirrorJobsForComment(tx, {
      task,
      comment,
      author: 'system',
      body,
      commentAdapters: input.commentAdapters,
    }));
  }

  await appendEvent(tx, {
    type: 'clarification.sla_breached',
    projectId: item.projectId,
    taskId: item.taskId,
    runId: item.runId ?? undefined,
    actor: 'system',
    payload: {
      threadId: item.threadId,
      openedRunId: item.openedRunId,
      threshold: 'escalate',
      ageSeconds: item.ageSeconds,
      escalateAfterSeconds: item.escalateAfterSeconds,
      expectedOwner: item.expectedOwner,
      commentId,
      breachedAt: input.now.toISOString(),
    },
  });

  return { commentCreated: commentId !== null, mirrorJobs };
}

function clarifySlaNotify(sla: ClarifySlaConfig | undefined): { comment: boolean; message?: string } {
  if (sla?.notify === false) return { comment: false };
  if (typeof sla?.notify === 'object') {
    return {
      comment: sla.notify.comment !== false,
      message: sla.notify.message,
    };
  }
  return { comment: true };
}

function defaultSlaComment(item: ClarificationSlaItem): string {
  const age = formatAge(item.ageSeconds);
  return `[AgentBoard] Clarification SLA breached for task ${item.taskKey}: ` +
    `${item.expectedOwner} has not answered the open question after ${age}.`;
}

function formatAge(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`;
  return `${Math.floor(seconds / 86400)}d`;
}

function stringPayload(payload: Record<string, unknown>, key: string): string | null {
  const value = payload[key];
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}
