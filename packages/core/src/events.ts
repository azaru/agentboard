import type { Db, EventRow } from './types.js';

export async function appendEvent(
  db: Db,
  e: {
    type: string;
    projectId?: string;
    taskId?: string;
    runId?: string;
    actor?: string;
    payload?: Record<string, unknown>;
  }
): Promise<EventRow> {
  const res = await db.query<{
    id: string;
    occurred_at: Date;
    type: string;
    project_id: string | null;
    task_id: string | null;
    run_id: string | null;
    actor: string;
    payload: Record<string, unknown>;
  }>(
    `INSERT INTO events (type, project_id, task_id, run_id, actor, payload)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING *`,
    [
      e.type,
      e.projectId ?? null,
      e.taskId ?? null,
      e.runId ?? null,
      e.actor ?? 'system',
      JSON.stringify(e.payload ?? {}),
    ]
  );
  return rowToEventRow(res.rows[0]!);
}

export async function listEvents(
  db: Db,
  f: { sinceId?: string; taskId?: string; type?: string; limit?: number }
): Promise<EventRow[]> {
  const conditions: string[] = [];
  const params: unknown[] = [];
  let idx = 1;

  if (f.sinceId !== undefined) {
    conditions.push(`id > $${idx++}`);
    params.push(f.sinceId);
  }
  if (f.taskId !== undefined) {
    // taskId in filter is the task UUID; but we also support looking up by task key
    conditions.push(`task_id = (SELECT id FROM tasks WHERE key = $${idx++})`);
    params.push(f.taskId);
  }
  if (f.type !== undefined) {
    conditions.push(`type = $${idx++}`);
    params.push(f.type);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const limit = f.limit ?? 500;
  const sql = `SELECT * FROM events ${where} ORDER BY id ASC LIMIT ${limit}`;

  const res = await db.query<{
    id: string;
    occurred_at: Date;
    type: string;
    project_id: string | null;
    task_id: string | null;
    run_id: string | null;
    actor: string;
    payload: Record<string, unknown>;
  }>(sql, params);

  return res.rows.map(rowToEventRow);
}

function rowToEventRow(row: {
  id: string;
  occurred_at: Date;
  type: string;
  project_id: string | null;
  task_id: string | null;
  run_id: string | null;
  actor: string;
  payload: Record<string, unknown>;
}): EventRow {
  return {
    id: String(row.id),
    occurredAt: row.occurred_at,
    type: row.type,
    projectId: row.project_id,
    taskId: row.task_id,
    runId: row.run_id,
    actor: row.actor,
    payload: row.payload,
  };
}
