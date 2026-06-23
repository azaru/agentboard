import type { Db, WorkflowActionRun, WorkflowActionStatus } from './types.js';

type WorkflowActionRunRow = {
  id: string;
  project_id: string;
  task_id: string | null;
  run_id: string | null;
  state: string;
  action_type: string;
  status: WorkflowActionStatus;
  input: Record<string, unknown>;
  output: Record<string, unknown>;
  error: string | null;
  started_at: Date | null;
  finished_at: Date | null;
  created_at: Date;
  updated_at: Date;
};

function rowToActionRun(row: WorkflowActionRunRow): WorkflowActionRun {
  return {
    id: row.id,
    projectId: row.project_id,
    taskId: row.task_id,
    runId: row.run_id,
    state: row.state,
    actionType: row.action_type,
    status: row.status,
    input: row.input ?? {},
    output: row.output ?? {},
    error: row.error,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function recordWorkflowActionRun(
  db: Db,
  input: {
    projectId: string;
    taskId?: string | null;
    runId?: string | null;
    state: string;
    actionType: string;
    status: WorkflowActionStatus;
    input?: Record<string, unknown>;
    output?: Record<string, unknown>;
    error?: string | null;
  }
): Promise<WorkflowActionRun> {
  const terminal = ['succeeded', 'failed', 'skipped'].includes(input.status);
  const res = await db.query<WorkflowActionRunRow>(
    `INSERT INTO workflow_action_runs (
       project_id, task_id, run_id, state, action_type, status, input, output,
       error, started_at, finished_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now(), CASE WHEN $10 THEN now() ELSE NULL END)
     RETURNING *`,
    [
      input.projectId,
      input.taskId ?? null,
      input.runId ?? null,
      input.state,
      input.actionType,
      input.status,
      JSON.stringify(input.input ?? {}),
      JSON.stringify(input.output ?? {}),
      input.error ?? null,
      terminal,
    ]
  );
  return rowToActionRun(res.rows[0]!);
}

export async function listWorkflowActionRuns(
  db: Db,
  filter: { projectId?: string; runId?: string; taskId?: string; limit?: number } = {}
): Promise<WorkflowActionRun[]> {
  const conditions: string[] = [];
  const params: unknown[] = [];
  let idx = 1;
  if (filter.projectId) {
    conditions.push(`project_id = $${idx++}`);
    params.push(filter.projectId);
  }
  if (filter.runId) {
    conditions.push(`run_id = $${idx++}`);
    params.push(filter.runId);
  }
  if (filter.taskId) {
    conditions.push(`task_id = $${idx++}`);
    params.push(filter.taskId);
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const limit = Math.min(Math.max(filter.limit ?? 100, 1), 500);
  const res = await db.query<WorkflowActionRunRow>(
    `SELECT *
     FROM workflow_action_runs
     ${where}
     ORDER BY created_at DESC
     LIMIT ${limit}`,
    params
  );
  return res.rows.map(rowToActionRun);
}
