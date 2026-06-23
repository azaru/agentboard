import type {
  Db,
  DocumentationSyncIssue,
  DocumentationSyncIssueSeverity,
  DocumentationSyncIssueSourceType,
} from './types.js';

type DocumentationSyncIssueRow = {
  id: string;
  project_id: string;
  integration_id: string;
  external_id: string;
  source_type: DocumentationSyncIssueSourceType;
  severity: DocumentationSyncIssueSeverity;
  message: string;
  details: Record<string, unknown>;
  last_seen_at: Date;
  resolved_at: Date | null;
  created_at: Date;
  updated_at: Date;
};

export interface DocumentationSyncIssueInput {
  projectId: string;
  integrationId: string;
  externalId: string;
  sourceType: DocumentationSyncIssueSourceType;
  severity: DocumentationSyncIssueSeverity;
  message: string;
  details?: Record<string, unknown>;
}

function rowToIssue(row: DocumentationSyncIssueRow): DocumentationSyncIssue {
  return {
    id: row.id,
    projectId: row.project_id,
    integrationId: row.integration_id,
    externalId: row.external_id,
    sourceType: row.source_type,
    severity: row.severity,
    message: row.message,
    details: row.details ?? {},
    lastSeenAt: row.last_seen_at,
    resolvedAt: row.resolved_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function recordDocumentationSyncIssue(
  db: Db,
  input: DocumentationSyncIssueInput
): Promise<DocumentationSyncIssue> {
  const res = await db.query<DocumentationSyncIssueRow>(
    `INSERT INTO documentation_sync_issues (
       project_id, integration_id, external_id, source_type, severity, message, details,
       last_seen_at, resolved_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, now(), NULL)
     ON CONFLICT (integration_id, external_id, source_type) DO UPDATE
       SET project_id = EXCLUDED.project_id,
           severity = EXCLUDED.severity,
           message = EXCLUDED.message,
           details = EXCLUDED.details,
           last_seen_at = now(),
           resolved_at = NULL,
           updated_at = now()
     RETURNING *`,
    [
      input.projectId,
      input.integrationId,
      input.externalId,
      input.sourceType,
      input.severity,
      input.message,
      JSON.stringify(input.details ?? {}),
    ]
  );
  return rowToIssue(res.rows[0]!);
}

export async function resolveDocumentationSyncIssue(
  db: Db,
  input: {
    integrationId: string;
    externalId: string;
    sourceType: DocumentationSyncIssueSourceType;
  }
): Promise<void> {
  await db.query(
    `UPDATE documentation_sync_issues
     SET resolved_at = now(), updated_at = now()
     WHERE integration_id = $1
       AND external_id = $2
       AND source_type = $3
       AND resolved_at IS NULL`,
    [input.integrationId, input.externalId, input.sourceType]
  );
}

export async function resolveStaleDocumentationSyncIssues(
  db: Db,
  input: {
    integrationId: string;
    sourceType: DocumentationSyncIssueSourceType;
    activeExternalIdsWithIssues: string[];
  }
): Promise<number> {
  const res = await db.query<{ id: string }>(
    `UPDATE documentation_sync_issues
     SET resolved_at = now(), updated_at = now()
     WHERE integration_id = $1
       AND source_type = $2
       AND resolved_at IS NULL
       AND NOT (external_id = ANY($3::text[]))
     RETURNING id`,
    [input.integrationId, input.sourceType, input.activeExternalIdsWithIssues]
  );
  return res.rowCount ?? 0;
}

export async function listDocumentationSyncIssues(
  db: Db,
  input: {
    projectId: string;
    includeResolved?: boolean;
    limit?: number;
  }
): Promise<DocumentationSyncIssue[]> {
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 200);
  const res = await db.query<DocumentationSyncIssueRow>(
    `SELECT *
     FROM documentation_sync_issues
     WHERE project_id = $1
       AND ($2::boolean OR resolved_at IS NULL)
     ORDER BY resolved_at NULLS FIRST, last_seen_at DESC
     LIMIT $3`,
    [input.projectId, input.includeResolved ?? false, limit]
  );
  return res.rows.map(rowToIssue);
}
