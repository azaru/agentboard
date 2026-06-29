import type { Db, DocumentationSyncIssue, RunStatus } from '../types.js';
import { listProjectMemorySyncIssues } from './projectMemoryQueries.js';
import { getProjectMetrics, type ProjectMetrics } from './projectMetrics.js';
import { listProjectOutboxIssues, type OutboxIssue } from '../outboxIssues.js';
import { listProjectClarificationSlaItems, type ClarificationSlaItem } from './clarificationSla.js';

export interface ProjectDashboard {
  projectId: string;
  generatedAt: string;
  metrics: ProjectMetrics;
  taskStateCounts: Array<{ state: string; count: number }>;
  openClarifications: ClarificationSlaItem[];
  recentRuns: Array<{
    id: string;
    taskKey: string;
    workflow: string;
    status: RunStatus;
    worker: string | null;
    agentProfile: string | null;
    error: string | null;
    createdAt: string;
    finishedAt: string | null;
  }>;
  verifyFailures: Array<{
    id: string;
    taskId: string | null;
    runId: string | null;
    occurredAt: string;
    actor: string;
    payload: Record<string, unknown>;
  }>;
  outboxIssues: OutboxIssue[];
  syncIssues: DocumentationSyncIssue[];
}

type TaskStateCountRow = { state: string; count: string | number };
type RecentRunRow = {
  id: string;
  task_key: string;
  workflow: string;
  status: RunStatus;
  worker: string | null;
  agent_profile: string | null;
  error: string | null;
  created_at: Date;
  finished_at: Date | null;
};
type VerifyFailureRow = {
  id: string;
  task_id: string | null;
  run_id: string | null;
  occurred_at: Date;
  actor: string;
  payload: Record<string, unknown>;
};

export async function getProjectDashboard(
  db: Db,
  input: { projectId: string; windowDays?: number; now?: Date }
): Promise<ProjectDashboard> {
  const now = input.now ?? new Date();
  const [metrics, taskStates, openClarifications, recentRuns, verifyFailures, outboxIssues, syncIssues] = await Promise.all([
    getProjectMetrics(db, { projectId: input.projectId, windowDays: input.windowDays, now }),
    getTaskStateCounts(db, input.projectId),
    listProjectClarificationSlaItems(db, { projectId: input.projectId, now, limit: 20 }),
    getRecentRuns(db, input.projectId),
    getRecentVerifyFailures(db, input.projectId),
    listProjectOutboxIssues(db, { projectId: input.projectId, limit: 20 }),
    listProjectMemorySyncIssues(db, { projectId: input.projectId, limit: 20 }),
  ]);

  return {
    projectId: input.projectId,
    generatedAt: now.toISOString(),
    metrics,
    taskStateCounts: taskStates,
    openClarifications,
    recentRuns,
    verifyFailures,
    outboxIssues,
    syncIssues,
  };
}

async function getTaskStateCounts(db: Db, projectId: string): Promise<Array<{ state: string; count: number }>> {
  const res = await db.query<TaskStateCountRow>(
    `SELECT state, count(*) AS count
     FROM tasks
     WHERE project_id = $1
       AND external_deleted_at IS NULL
     GROUP BY state
     ORDER BY state`,
    [projectId]
  );
  return res.rows.map(row => ({
    state: row.state,
    count: Number(row.count),
  }));
}

async function getRecentRuns(db: Db, projectId: string): Promise<ProjectDashboard['recentRuns']> {
  const res = await db.query<RecentRunRow>(
    `SELECT r.id, t.key AS task_key, r.workflow, r.status, r.worker,
            r.agent_profile_snapshot->>'key' AS agent_profile,
            r.error, r.created_at, r.finished_at
     FROM runs r
     JOIN tasks t ON t.id = r.task_id
     WHERE t.project_id = $1
     ORDER BY r.created_at DESC
     LIMIT 20`,
    [projectId]
  );
  return res.rows.map(row => ({
    id: row.id,
    taskKey: row.task_key,
    workflow: row.workflow,
    status: row.status,
    worker: row.worker,
    agentProfile: row.agent_profile,
    error: row.error,
    createdAt: row.created_at.toISOString(),
    finishedAt: row.finished_at?.toISOString() ?? null,
  }));
}

async function getRecentVerifyFailures(db: Db, projectId: string): Promise<ProjectDashboard['verifyFailures']> {
  const res = await db.query<VerifyFailureRow>(
    `SELECT id, task_id, run_id, occurred_at, actor, payload
     FROM events
     WHERE project_id = $1
       AND type = 'workflow.verify_failed'
     ORDER BY occurred_at DESC
     LIMIT 20`,
    [projectId]
  );
  return res.rows.map(row => ({
    id: row.id,
    taskId: row.task_id,
    runId: row.run_id,
    occurredAt: row.occurred_at.toISOString(),
    actor: row.actor,
    payload: row.payload ?? {},
  }));
}
