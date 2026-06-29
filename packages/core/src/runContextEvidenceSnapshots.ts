import { createHash } from 'node:crypto';
import type pg from 'pg';
import type {
  ContextEvidence,
  DeliveredContextFile,
  Db,
  RunContextEvidenceSnapshot,
} from './types.js';
import { ConflictError, NotFoundError } from './errors.js';
import { contextBudgetFromAgentProfile } from './contextScoring.js';
import { withTransaction } from './db.js';

type RunContextEvidenceSnapshotRow = {
  id: string;
  project_id: string;
  run_id: string;
  task_id: string;
  source_keys: unknown;
  evidence: unknown;
  documentation: unknown;
  metadata: Record<string, unknown>;
  rendered_context: string | null;
  rendered_context_hash: string | null;
  rendered_context_bytes: number | null;
  rendered_context_tokens_estimate: number | null;
  rendered_context_recorded_at: Date | null;
  delivered_context_files: unknown;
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

function deliveredContextFileArray(value: unknown): DeliveredContextFile[] {
  return Array.isArray(value) ? value.filter((item): item is DeliveredContextFile =>
    item !== null &&
    typeof item === 'object' &&
    typeof (item as DeliveredContextFile).path === 'string' &&
    typeof (item as DeliveredContextFile).content === 'string' &&
    typeof (item as DeliveredContextFile).hash === 'string' &&
    typeof (item as DeliveredContextFile).bytes === 'number' &&
    typeof (item as DeliveredContextFile).tokensEstimate === 'number'
  ) : [];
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
    renderedContext: row.rendered_context,
    renderedContextHash: row.rendered_context_hash,
    renderedContextBytes: row.rendered_context_bytes,
    renderedContextTokensEstimate: row.rendered_context_tokens_estimate,
    renderedContextRecordedAt: row.rendered_context_recorded_at,
    deliveredContextFiles: deliveredContextFileArray(row.delivered_context_files),
    createdAt: row.created_at,
  };
}

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function estimateTokens(value: string, charsPerToken: number): number {
  if (value.length === 0) return 0;
  return Math.ceil(value.length / Math.max(charsPerToken, 1));
}

function normalizeDeliveredContextFiles(
  files: Array<{ path: string; content: string }> | undefined,
  charsPerToken: number
): DeliveredContextFile[] {
  const normalized = new Map<string, DeliveredContextFile>();
  for (const file of files ?? []) {
    const path = file.path.trim();
    if (!path) continue;
    normalized.set(path, {
      path,
      content: file.content,
      hash: sha256(file.content),
      bytes: Buffer.byteLength(file.content, 'utf8'),
      tokensEstimate: estimateTokens(file.content, charsPerToken),
    });
  }
  return [...normalized.values()].sort((left, right) => left.path.localeCompare(right.path));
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

async function doRecordRunDeliveredContext(
  tx: pg.PoolClient,
  input: {
    runId: string;
    worker: string;
    renderedContext: string;
    files?: Array<{ path: string; content: string }>;
  }
): Promise<RunContextEvidenceSnapshot> {
  const runRes = await tx.query<{
    status: string;
    worker: string | null;
    agent_profile_snapshot: unknown;
  }>(
    'SELECT status, worker, agent_profile_snapshot FROM runs WHERE id = $1',
    [input.runId]
  );
  if (runRes.rows.length === 0) throw new NotFoundError(`Run '${input.runId}' not found`);

  const run = runRes.rows[0]!;
  if (run.status !== 'running') {
    throw new ConflictError(`Run '${input.runId}' is not running (current: ${run.status})`);
  }
  if (run.worker !== input.worker) {
    throw new ConflictError(`Run '${input.runId}' is owned by worker '${run.worker ?? 'unknown'}'`);
  }

  const renderedContextHash = sha256(input.renderedContext);
  const renderedContextBytes = Buffer.byteLength(input.renderedContext, 'utf8');
  const { charsPerToken } = contextBudgetFromAgentProfile(run.agent_profile_snapshot);
  const renderedContextTokensEstimate = estimateTokens(input.renderedContext, charsPerToken);
  const deliveredContextFiles = normalizeDeliveredContextFiles(input.files, charsPerToken);
  const existing = await tx.query<RunContextEvidenceSnapshotRow>(
    'SELECT * FROM run_context_evidence_snapshots WHERE run_id = $1',
    [input.runId]
  );
  if (!existing.rows[0]) throw new NotFoundError(`Run evidence snapshot '${input.runId}' was not prepared`);
  if (existing.rows[0].rendered_context_hash) {
    const existingFiles = JSON.stringify(deliveredContextFileArray(existing.rows[0].delivered_context_files));
    const nextFiles = JSON.stringify(deliveredContextFiles);
    if (existing.rows[0].rendered_context_hash === renderedContextHash && existingFiles === nextFiles) {
      return rowToSnapshot(existing.rows[0]);
    }
    throw new ConflictError(`Delivered context for run '${input.runId}' was already recorded`);
  }

  const res = await tx.query<RunContextEvidenceSnapshotRow>(
    `UPDATE run_context_evidence_snapshots
     SET rendered_context = $2,
         rendered_context_hash = $3,
         rendered_context_bytes = $4,
         rendered_context_tokens_estimate = $5,
         rendered_context_recorded_at = now(),
         delivered_context_files = $6
     WHERE run_id = $1
     RETURNING *`,
    [
      input.runId,
      input.renderedContext,
      renderedContextHash,
      renderedContextBytes,
      renderedContextTokensEstimate,
      JSON.stringify(deliveredContextFiles),
    ]
  );
  return rowToSnapshot(res.rows[0]!);
}

export async function recordRunDeliveredContext(
  db: Db,
  input: {
    runId: string;
    worker: string;
    renderedContext: string;
    files?: Array<{ path: string; content: string }>;
  }
): Promise<RunContextEvidenceSnapshot> {
  if ('totalCount' in db) {
    return withTransaction(db as pg.Pool, (tx) => doRecordRunDeliveredContext(tx, input));
  }
  return doRecordRunDeliveredContext(db as pg.PoolClient, input);
}
