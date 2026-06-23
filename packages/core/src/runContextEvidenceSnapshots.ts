import type {
  ContextEvidence,
  Db,
  RunContextEvidenceSnapshot,
} from './types.js';

type RunContextEvidenceSnapshotRow = {
  id: string;
  project_id: string;
  run_id: string;
  task_id: string;
  source_keys: unknown;
  evidence: unknown;
  documentation: unknown;
  metadata: Record<string, unknown>;
  created_at: Date;
};

export type RunDocumentationEvidence = RunContextEvidenceSnapshot['documentation'];

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function evidenceArray(value: unknown): ContextEvidence[] {
  return Array.isArray(value) ? value as ContextEvidence[] : [];
}

function documentationArray(value: unknown): RunDocumentationEvidence {
  return Array.isArray(value) ? value as RunDocumentationEvidence : [];
}

function rowToSnapshot(row: RunContextEvidenceSnapshotRow): RunContextEvidenceSnapshot {
  return {
    id: row.id,
    projectId: row.project_id,
    runId: row.run_id,
    taskId: row.task_id,
    sourceKeys: stringArray(row.source_keys),
    evidence: evidenceArray(row.evidence),
    documentation: documentationArray(row.documentation),
    metadata: row.metadata ?? {},
    createdAt: row.created_at,
  };
}

export async function createRunContextEvidenceSnapshot(
  db: Db,
  input: {
    projectId: string;
    runId: string;
    taskId: string;
    sourceKeys: string[];
    evidence: ContextEvidence[];
    documentation: RunDocumentationEvidence;
    metadata?: Record<string, unknown>;
  }
): Promise<RunContextEvidenceSnapshot> {
  const res = await db.query<RunContextEvidenceSnapshotRow>(
    `INSERT INTO run_context_evidence_snapshots (
       project_id, run_id, task_id, source_keys, evidence, documentation, metadata
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (run_id) DO NOTHING
     RETURNING *`,
    [
      input.projectId,
      input.runId,
      input.taskId,
      JSON.stringify(input.sourceKeys),
      JSON.stringify(input.evidence),
      JSON.stringify(input.documentation),
      JSON.stringify(input.metadata ?? {}),
    ]
  );
  if (res.rows[0]) return rowToSnapshot(res.rows[0]);
  const existing = await getRunContextEvidenceSnapshot(db, input.runId);
  if (!existing) throw new Error(`Run evidence snapshot for '${input.runId}' was not created`);
  return existing;
}

export async function getRunContextEvidenceSnapshot(
  db: Db,
  runId: string
): Promise<RunContextEvidenceSnapshot | null> {
  const res = await db.query<RunContextEvidenceSnapshotRow>(
    'SELECT * FROM run_context_evidence_snapshots WHERE run_id = $1',
    [runId]
  );
  return res.rows[0] ? rowToSnapshot(res.rows[0]) : null;
}

export async function listRunContextEvidenceSnapshots(
  db: Db,
  input: { projectId: string; limit?: number }
): Promise<RunContextEvidenceSnapshot[]> {
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 200);
  const res = await db.query<RunContextEvidenceSnapshotRow>(
    `SELECT *
     FROM run_context_evidence_snapshots
     WHERE project_id = $1
     ORDER BY created_at DESC
     LIMIT $2`,
    [input.projectId, limit]
  );
  return res.rows.map(rowToSnapshot);
}
