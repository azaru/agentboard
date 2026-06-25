import type {
  Db,
  DocumentationDocument,
  DocumentationPublishJob,
  DocumentationPublishJobStatus,
  DocumentationSearchResult,
} from './types.js';
import { NotFoundError, ValidationError } from './errors.js';
import { appendEvent } from './events.js';
import { createEmbeddingProviderFromEnv, type EmbeddingProvider } from './embeddingProvider.js';
import { withTransaction } from './db.js';
import { MAX_OUTBOX_ATTEMPTS, OUTBOX_STALE_RUNNING_INTERVAL } from './outboxIssues.js';
import {
  enqueueSemanticMemoryIndexJob,
  searchDocumentationSemantically,
} from './semanticMemory.js';

type DocumentationDocumentRow = {
  id: string;
  project_id: string;
  integration_id: string;
  external_id: string;
  space_key: string;
  title: string;
  url: string;
  labels: unknown;
  version_number: number;
  source_updated_at: Date | null;
  body_storage: string;
  body_markdown: string;
  metadata: Record<string, unknown>;
  deleted_at: Date | null;
  publish_key: string | null;
  created_at: Date;
  updated_at: Date;
};

type DocumentationPublishJobRow = {
  id: string;
  project_id: string;
  integration_id: string;
  run_id: string | null;
  task_id: string | null;
  artifact_name: string;
  artifact_content: string;
  artifact_mime_type: string | null;
  publish_key: string;
  title: string;
  space_key: string;
  parent_id: string | null;
  labels: unknown;
  status: DocumentationPublishJobStatus;
  attempts: number;
  next_attempt_at: Date;
  last_error: string | null;
  confluence_page_id: string | null;
  created_at: Date;
  updated_at: Date;
};

export interface DocumentationDocumentInput {
  projectId: string;
  integrationId: string;
  externalId: string;
  spaceKey: string;
  title: string;
  url: string;
  labels?: string[];
  versionNumber?: number;
  sourceUpdatedAt?: Date | string | null;
  bodyStorage?: string;
  bodyMarkdown?: string;
  metadata?: Record<string, unknown>;
  publishKey?: string | null;
}

export interface DocumentationPublishJobInput {
  projectId: string;
  integrationId: string;
  runId?: string | null;
  taskId?: string | null;
  artifactName: string;
  artifactContent: string;
  artifactMimeType?: string | null;
  publishKey: string;
  title: string;
  spaceKey: string;
  parentId?: string | null;
  labels?: string[];
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function rowToDocument(row: DocumentationDocumentRow): DocumentationDocument {
  return {
    id: row.id,
    projectId: row.project_id,
    integrationId: row.integration_id,
    externalId: row.external_id,
    spaceKey: row.space_key,
    title: row.title,
    url: row.url,
    labels: stringArray(row.labels),
    versionNumber: row.version_number,
    sourceUpdatedAt: row.source_updated_at,
    bodyStorage: row.body_storage,
    bodyMarkdown: row.body_markdown,
    metadata: row.metadata ?? {},
    deletedAt: row.deleted_at,
    publishKey: row.publish_key,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToPublishJob(row: DocumentationPublishJobRow): DocumentationPublishJob {
  return {
    id: row.id,
    projectId: row.project_id,
    integrationId: row.integration_id,
    runId: row.run_id,
    taskId: row.task_id,
    artifactName: row.artifact_name,
    artifactContent: row.artifact_content,
    artifactMimeType: row.artifact_mime_type,
    publishKey: row.publish_key,
    title: row.title,
    spaceKey: row.space_key,
    parentId: row.parent_id,
    labels: stringArray(row.labels),
    status: row.status,
    attempts: row.attempts,
    nextAttemptAt: row.next_attempt_at,
    lastError: row.last_error,
    confluencePageId: row.confluence_page_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function getProjectId(db: Db, projectIdOrSlug: string): Promise<string> {
  const res = await db.query<{ id: string }>(
    'SELECT id FROM projects WHERE id::text = $1 OR slug = $1',
    [projectIdOrSlug]
  );
  if (res.rows.length === 0) throw new NotFoundError(`Project '${projectIdOrSlug}' not found`);
  return res.rows[0]!.id;
}

export async function upsertDocumentationDocument(
  db: Db,
  doc: DocumentationDocumentInput
): Promise<DocumentationDocument> {
  if (!doc.externalId.trim()) throw new ValidationError('externalId is required', ['externalId is required']);
  if (!doc.title.trim()) throw new ValidationError('title is required', ['title is required']);
  if (!doc.spaceKey.trim()) throw new ValidationError('spaceKey is required', ['spaceKey is required']);

  const upsert = async (tx: Db): Promise<DocumentationDocument> => {
    const res = await tx.query<DocumentationDocumentRow>(
      `INSERT INTO documentation_documents (
         project_id, integration_id, external_id, space_key, title, url, labels,
         version_number, source_updated_at, body_storage, body_markdown, metadata, publish_key
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       ON CONFLICT (integration_id, external_id) DO UPDATE
         SET space_key = EXCLUDED.space_key,
             title = EXCLUDED.title,
             url = EXCLUDED.url,
             labels = EXCLUDED.labels,
             version_number = EXCLUDED.version_number,
             source_updated_at = EXCLUDED.source_updated_at,
             body_storage = EXCLUDED.body_storage,
             body_markdown = EXCLUDED.body_markdown,
             metadata = EXCLUDED.metadata,
             publish_key = COALESCE(EXCLUDED.publish_key, documentation_documents.publish_key),
             deleted_at = NULL,
             updated_at = now()
       RETURNING *`,
      [
        doc.projectId,
        doc.integrationId,
        doc.externalId,
        doc.spaceKey,
        doc.title,
        doc.url,
        JSON.stringify(doc.labels ?? []),
        doc.versionNumber ?? 0,
        doc.sourceUpdatedAt ?? null,
        doc.bodyStorage ?? '',
        doc.bodyMarkdown ?? '',
        JSON.stringify(doc.metadata ?? {}),
        doc.publishKey ?? null,
      ]
    );
    const document = rowToDocument(res.rows[0]!);
    await enqueueSemanticMemoryIndexJob({
      db: tx,
      projectId: document.projectId,
      sourceType: 'documentation_document',
      sourceId: document.id,
      reason: 'documentation.upserted',
    });
    return document;
  };

  if ('totalCount' in db) {
    return withTransaction(db, upsert);
  }
  return upsert(db);
}

export async function markMissingDocumentationDeleted(
  db: Db,
  integrationId: string,
  activeExternalIds: string[]
): Promise<number> {
  const res = await db.query<{ id: string }>(
    `UPDATE documentation_documents
     SET deleted_at = now(), updated_at = now()
     WHERE integration_id = $1
       AND deleted_at IS NULL
       AND NOT (external_id = ANY($2))
     RETURNING id`,
    [integrationId, activeExternalIds]
  );
  return res.rowCount ?? 0;
}

export async function updateDocumentationSyncState(
  db: Db,
  integrationId: string,
  input: { cursor?: string | null; lastSourceUpdatedAt?: Date | string | null; metadata?: Record<string, unknown> }
): Promise<void> {
  await db.query(
    `INSERT INTO documentation_sync_state (
       integration_id, cursor, last_synced_at, last_source_updated_at, metadata
     )
     VALUES ($1, $2, now(), $3, $4)
     ON CONFLICT (integration_id) DO UPDATE
       SET cursor = EXCLUDED.cursor,
           last_synced_at = EXCLUDED.last_synced_at,
           last_source_updated_at = EXCLUDED.last_source_updated_at,
           metadata = EXCLUDED.metadata,
           updated_at = now()`,
    [
      integrationId,
      input.cursor ?? null,
      input.lastSourceUpdatedAt ?? null,
      JSON.stringify(input.metadata ?? {}),
    ]
  );
}

export async function searchDocumentation(
  db: Db,
  projectIdOrSlug: string,
  input: { query?: string; limit?: number; embeddingProvider?: EmbeddingProvider | null }
): Promise<DocumentationSearchResult[]> {
  const projectId = await getProjectId(db, projectIdOrSlug);
  const limit = Math.min(Math.max(input.limit ?? 5, 1), 20);
  const query = input.query?.trim();

  if (!query) {
    const res = await db.query<DocumentationDocumentRow & { score: number }>(
      `SELECT *, 0::float AS score
       FROM documentation_documents
       WHERE project_id = $1 AND deleted_at IS NULL
       ORDER BY updated_at DESC
       LIMIT $2`,
      [projectId, limit]
    );
    return res.rows.map((row) => ({
      id: row.id,
      title: row.title,
      url: row.url,
      spaceKey: row.space_key,
      score: Number(row.score),
      content: row.body_markdown,
    }));
  }

  const embeddingProvider = input.embeddingProvider ?? createEmbeddingProviderFromEnv();
  if (embeddingProvider) {
    try {
      const semanticRows = await searchDocumentationSemantically(db, projectId, {
        query,
        limit,
        embeddingProvider,
      });
      if (semanticRows.length > 0) return semanticRows;
    } catch {
      // Fall back to lexical search. Context gathering must keep working when
      // the optional BYO embedding endpoint is unavailable.
    }
  }

  const res = await db.query<DocumentationDocumentRow & { score: number }>(
    `WITH q AS (SELECT websearch_to_tsquery('english', $2) AS query)
     SELECT documentation_documents.*, ts_rank_cd(search_vector, q.query)::float AS score
     FROM documentation_documents, q
     WHERE project_id = $1
       AND deleted_at IS NULL
       AND search_vector @@ q.query
     ORDER BY score DESC, updated_at DESC
     LIMIT $3`,
    [projectId, query, limit]
  );
  const rows = res.rows.length > 0 ? res.rows : (await db.query<DocumentationDocumentRow & { score: number }>(
    `SELECT *, 0.01::float AS score
     FROM documentation_documents
     WHERE project_id = $1
       AND deleted_at IS NULL
       AND (
         title ILIKE ANY($2)
         OR body_markdown ILIKE ANY($2)
       )
     ORDER BY updated_at DESC
     LIMIT $3`,
    [
      projectId,
      query.split(/[^a-zA-Z0-9]+/).filter(term => term.length > 2).slice(0, 12).map(term => `%${term}%`),
      limit,
    ]
  )).rows;
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    url: row.url,
    spaceKey: row.space_key,
    score: Number(row.score),
    content: row.body_markdown,
  }));
}

export async function getDocumentationDocument(
  db: Db,
  projectIdOrSlug: string,
  docId: string
): Promise<DocumentationDocument | null> {
  const projectId = await getProjectId(db, projectIdOrSlug);
  const res = await db.query<DocumentationDocumentRow>(
    `SELECT *
     FROM documentation_documents
     WHERE project_id = $1 AND id = $2 AND deleted_at IS NULL`,
    [projectId, docId]
  );
  return res.rows[0] ? rowToDocument(res.rows[0]) : null;
}

export async function getDocumentationDocumentByPublishKey(
  db: Db,
  projectId: string,
  publishKey: string
): Promise<DocumentationDocument | null> {
  const res = await db.query<DocumentationDocumentRow>(
    `SELECT *
     FROM documentation_documents
     WHERE project_id = $1 AND publish_key = $2 AND deleted_at IS NULL`,
    [projectId, publishKey]
  );
  return res.rows[0] ? rowToDocument(res.rows[0]) : null;
}

export async function enqueueDocumentationPublishJob(
  db: Db,
  input: DocumentationPublishJobInput
): Promise<DocumentationPublishJob> {
  const res = await db.query<DocumentationPublishJobRow>(
    `INSERT INTO documentation_publish_jobs (
       project_id, integration_id, run_id, task_id, artifact_name, artifact_content,
       artifact_mime_type, publish_key, title, space_key, parent_id, labels
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     RETURNING *`,
    [
      input.projectId,
      input.integrationId,
      input.runId ?? null,
      input.taskId ?? null,
      input.artifactName,
      input.artifactContent,
      input.artifactMimeType ?? null,
      input.publishKey,
      input.title,
      input.spaceKey,
      input.parentId ?? null,
      JSON.stringify(input.labels ?? []),
    ]
  );
  const job = rowToPublishJob(res.rows[0]!);
  await appendEvent(db, {
    type: 'documentation.publish_queued',
    taskId: input.taskId ?? undefined,
    runId: input.runId ?? undefined,
    actor: 'system',
    payload: {
      integrationId: input.integrationId,
      artifactName: input.artifactName,
      publishKey: input.publishKey,
      jobId: job.id,
    },
  });
  return job;
}

export async function claimDocumentationPublishJobs(
  db: Db,
  integrationId: string,
  limit = 10
): Promise<DocumentationPublishJob[]> {
  const res = await db.query<DocumentationPublishJobRow>(
    `WITH selected AS (
       SELECT id
       FROM documentation_publish_jobs
       WHERE integration_id = $1
         AND attempts < ${MAX_OUTBOX_ATTEMPTS}
         AND (
           (status in ('pending', 'failed') AND next_attempt_at <= now())
           OR (status = 'running' AND updated_at < now() - interval '${OUTBOX_STALE_RUNNING_INTERVAL}')
         )
       ORDER BY created_at
       FOR UPDATE SKIP LOCKED
       LIMIT $2
     )
     UPDATE documentation_publish_jobs j
     SET status = 'running',
         attempts = attempts + 1,
         updated_at = now()
     FROM selected
     WHERE j.id = selected.id
     RETURNING j.*`,
    [integrationId, limit]
  );
  return res.rows.map(rowToPublishJob);
}

export async function markDocumentationPublishJobSucceeded(
  db: Db,
  jobId: string,
  confluencePageId: string
): Promise<void> {
  await db.query(
    `UPDATE documentation_publish_jobs
     SET status = 'succeeded',
         confluence_page_id = $2,
         last_error = NULL,
         updated_at = now()
     WHERE id = $1`,
    [jobId, confluencePageId]
  );
}

export async function markDocumentationPublishJobFailed(
  db: Db,
  jobId: string,
  error: string
): Promise<void> {
  await db.query(
    `UPDATE documentation_publish_jobs
     SET status = 'failed',
         last_error = $2,
         next_attempt_at = now() + interval '5 minutes',
         updated_at = now()
     WHERE id = $1`,
    [jobId, error]
  );
}
