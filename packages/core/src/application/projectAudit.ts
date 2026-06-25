import type { Db } from '../types.js';

export type AuditResult = 'allowed' | 'blocked' | 'succeeded' | 'failed' | 'recorded';

export interface ProjectAuditEvent {
  id: string;
  occurredAt: Date;
  actor: string;
  action: string;
  target: {
    projectId: string | null;
    taskId: string | null;
    runId: string | null;
  };
  result: AuditResult;
  payload: Record<string, unknown>;
}

export interface ProjectAuditExportInput {
  projectId: string;
  actor?: string;
  type?: string;
  since?: Date;
  until?: Date;
  limit?: number;
}

type AuditEventRow = {
  id: string;
  occurred_at: Date;
  type: string;
  project_id: string | null;
  task_id: string | null;
  run_id: string | null;
  actor: string;
  payload: Record<string, unknown>;
};

function resultForEvent(type: string, payload: Record<string, unknown>): AuditResult {
  if (type.endsWith('_blocked') || type.endsWith('.blocked')) return 'blocked';
  if (type.endsWith('_failed') || type.endsWith('.failed')) return 'failed';
  if (type.endsWith('_passed') || type.endsWith('.allowed') || type.endsWith('.succeeded')) return 'succeeded';
  if (payload['result'] === 'blocked' || payload['allowed'] === false) return 'blocked';
  if (payload['result'] === 'failed' || payload['passed'] === false) return 'failed';
  if (payload['result'] === 'allowed' || payload['allowed'] === true || payload['passed'] === true) return 'allowed';
  return 'recorded';
}

function rowToAuditEvent(row: AuditEventRow): ProjectAuditEvent {
  const payload = row.payload ?? {};
  return {
    id: String(row.id),
    occurredAt: row.occurred_at,
    actor: row.actor,
    action: row.type,
    target: {
      projectId: row.project_id,
      taskId: row.task_id,
      runId: row.run_id,
    },
    result: resultForEvent(row.type, payload),
    payload,
  };
}

export async function exportProjectAuditEvents(
  db: Db,
  input: ProjectAuditExportInput
): Promise<ProjectAuditEvent[]> {
  const conditions = ['project_id = $1'];
  const params: unknown[] = [input.projectId];

  if (input.actor) {
    params.push(input.actor);
    conditions.push(`actor = $${params.length}`);
  }
  if (input.type) {
    params.push(input.type);
    conditions.push(`type = $${params.length}`);
  }
  if (input.since) {
    params.push(input.since);
    conditions.push(`occurred_at >= $${params.length}`);
  }
  if (input.until) {
    params.push(input.until);
    conditions.push(`occurred_at <= $${params.length}`);
  }

  const limit = Math.min(Math.max(input.limit ?? 500, 1), 5000);
  params.push(limit);

  const res = await db.query<AuditEventRow>(
    `SELECT id, occurred_at, type, project_id, task_id, run_id, actor, payload
     FROM events
     WHERE ${conditions.join(' AND ')}
     ORDER BY occurred_at ASC, id ASC
     LIMIT $${params.length}`,
    params
  );
  return res.rows.map(rowToAuditEvent);
}
