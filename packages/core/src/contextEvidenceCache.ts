import type { ContextEvidence, ContextEvidenceCacheEntry, Db } from './types.js';

type CacheRow = {
  id: string;
  project_id: string;
  source_key: string;
  subject_type: string;
  subject_id: string;
  provider: string;
  content_hash: string;
  evidence: unknown;
  expires_at: Date;
  metadata: Record<string, unknown>;
  created_at: Date;
  updated_at: Date;
};

function rowToEntry(row: CacheRow): ContextEvidenceCacheEntry {
  return {
    id: row.id,
    projectId: row.project_id,
    sourceKey: row.source_key,
    subjectType: row.subject_type,
    subjectId: row.subject_id,
    provider: row.provider,
    contentHash: row.content_hash,
    evidence: Array.isArray(row.evidence) ? row.evidence as ContextEvidence[] : [],
    expiresAt: row.expires_at,
    metadata: row.metadata ?? {},
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function getContextEvidenceCache(
  db: Db,
  input: {
    projectId: string;
    sourceKey: string;
    subjectType: string;
    subjectId: string;
    provider: string;
    contentHash: string;
    allowStale?: boolean;
  }
): Promise<ContextEvidenceCacheEntry | null> {
  const res = await db.query<CacheRow>(
    `SELECT *
     FROM context_evidence_cache
     WHERE project_id = $1
       AND source_key = $2
       AND subject_type = $3
       AND subject_id = $4
       AND provider = $5
       AND content_hash = $6
       AND ($7::boolean = true OR expires_at > now())`,
    [
      input.projectId,
      input.sourceKey,
      input.subjectType,
      input.subjectId,
      input.provider,
      input.contentHash,
      input.allowStale === true,
    ]
  );
  return res.rows[0] ? rowToEntry(res.rows[0]) : null;
}

export async function setContextEvidenceCache(
  db: Db,
  input: {
    projectId: string;
    sourceKey: string;
    subjectType: string;
    subjectId: string;
    provider: string;
    contentHash: string;
    evidence: ContextEvidence[];
    ttlSeconds: number;
    metadata?: Record<string, unknown>;
  }
): Promise<ContextEvidenceCacheEntry> {
  const res = await db.query<CacheRow>(
    `INSERT INTO context_evidence_cache (
       project_id, source_key, subject_type, subject_id, provider, content_hash,
       evidence, expires_at, metadata
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, now() + ($8::int * interval '1 second'), $9)
     ON CONFLICT (project_id, source_key, subject_type, subject_id, provider) DO UPDATE
       SET content_hash = EXCLUDED.content_hash,
           evidence = EXCLUDED.evidence,
           expires_at = EXCLUDED.expires_at,
           metadata = EXCLUDED.metadata,
           updated_at = now()
     RETURNING *`,
    [
      input.projectId,
      input.sourceKey,
      input.subjectType,
      input.subjectId,
      input.provider,
      input.contentHash,
      JSON.stringify(input.evidence),
      Math.max(input.ttlSeconds, 1),
      JSON.stringify(input.metadata ?? {}),
    ]
  );
  return rowToEntry(res.rows[0]!);
}
