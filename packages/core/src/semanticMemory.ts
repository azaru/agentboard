import { createHash } from 'node:crypto';
import type { ContextDoc, ContextEvidence, Db, DocumentationSearchResult, Task } from './types.js';
import type { EmbeddingProvider } from './embeddingProvider.js';
import { OUTBOX_STALE_RUNNING_INTERVAL } from './outboxIssues.js';

const DEFAULT_CHUNK_MAX_CHARS = 1800;
const DEFAULT_CHUNK_OVERLAP_CHARS = 200;
const MAX_SEMANTIC_MEMORY_JOB_ATTEMPTS = 5;
const SEMANTIC_MEMORY_RETRY_DELAY = '5 minutes';

export type SemanticMemorySourceType = 'documentation_document' | 'task';
export type SemanticMemoryIndexJobStatus = 'pending' | 'running' | 'succeeded' | 'failed';

export interface SemanticMemoryIndexJob {
  id: string;
  projectId: string;
  sourceType: SemanticMemorySourceType;
  sourceId: string;
  reason: string;
  status: SemanticMemoryIndexJobStatus;
  attempts: number;
  nextAttemptAt: Date;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface SemanticMemoryIndexResult {
  indexed: number;
  deleted: number;
  failed: number;
  skipped: number;
}

type DocumentationSemanticRow = {
  id: string;
  title: string;
  url: string;
  space_key: string;
  body_markdown: string;
  score: number;
};

type SimilarTaskRow = {
  id: string;
  key: string;
  title: string;
  description: string;
  state: string;
  created_at: Date;
  updated_at: Date;
  score: number;
};

type ContextDocRow = {
  name: string;
  version: number;
  content: string;
  created_by: string;
  created_at: Date;
};

type SemanticMemoryIndexJobRow = {
  id: string;
  project_id: string;
  source_type: SemanticMemorySourceType;
  source_id: string;
  reason: string;
  status: SemanticMemoryIndexJobStatus;
  attempts: number;
  next_attempt_at: Date;
  last_error: string | null;
  created_at: Date;
  updated_at: Date;
};

type TaskSemanticSourceRow = {
  id: string;
  project_id: string;
  key: string;
  title: string;
  description: string;
  state: string;
  metadata: unknown;
  external_provider: string | null;
  external_id: string | null;
  external_deleted_at: Date | null;
  claimed_by: string | null;
  lease_expires_at: Date | null;
  created_at: Date;
  updated_at: Date;
};

type DocumentationSemanticSourceRow = {
  id: string;
  project_id: string;
  title: string;
  body_markdown: string;
};

export interface SemanticSearchOptions {
  embeddingProvider?: EmbeddingProvider | null;
}

export interface ChunkTextOptions {
  maxChars?: number;
  overlapChars?: number;
}

function rowToSemanticMemoryJob(row: SemanticMemoryIndexJobRow): SemanticMemoryIndexJob {
  return {
    id: row.id,
    projectId: row.project_id,
    sourceType: row.source_type,
    sourceId: row.source_id,
    reason: row.reason,
    status: row.status,
    attempts: row.attempts,
    nextAttemptAt: row.next_attempt_at,
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function hashSemanticContent(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

export function chunkSemanticText(content: string, options: ChunkTextOptions = {}): string[] {
  const normalized = content.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];
  const maxChars = Math.max(options.maxChars ?? DEFAULT_CHUNK_MAX_CHARS, 100);
  const overlapChars = Math.min(Math.max(options.overlapChars ?? DEFAULT_CHUNK_OVERLAP_CHARS, 0), maxChars - 1);
  const chunks: string[] = [];
  let start = 0;
  while (start < normalized.length) {
    const hardEnd = Math.min(start + maxChars, normalized.length);
    let end = hardEnd;
    if (hardEnd < normalized.length) {
      const boundary = normalized.lastIndexOf(' ', hardEnd);
      if (boundary > start + Math.floor(maxChars * 0.6)) end = boundary;
    }
    const chunk = normalized.slice(start, end).trim();
    if (chunk) chunks.push(chunk);
    if (end >= normalized.length) break;
    start = Math.max(end - overlapChars, start + 1);
  }
  return chunks;
}

function vectorLiteral(vector: number[]): string {
  return `[${vector.map(value => {
    if (!Number.isFinite(value)) throw new Error('Embedding vector contains a non-finite number');
    return String(value);
  }).join(',')}]`;
}

function renderTaskSearchContent(task: Pick<Task, 'title' | 'description'>): string {
  return [task.title, task.description].filter(Boolean).join('\n');
}

function renderDocumentationSearchContent(input: { title: string; bodyMarkdown: string }): string {
  return [input.title, input.bodyMarkdown].filter(Boolean).join('\n');
}

async function replaceEmbeddings(input: {
  db: Db;
  projectId: string;
  sourceType: 'documentation_document' | 'task';
  sourceId: string;
  content: string;
  metadata?: Record<string, unknown>;
  embeddingProvider: EmbeddingProvider;
}): Promise<number> {
  const chunks = chunkSemanticText(input.content);
  if (chunks.length === 0) {
    await input.db.query(
      `DELETE FROM memory_embeddings
       WHERE source_type = $1
         AND source_id = $2
         AND model = $3`,
      [input.sourceType, input.sourceId, input.embeddingProvider.model]
    );
    return 0;
  }

  const embeddings = await input.embeddingProvider.embed({ texts: chunks });
  await input.db.query(
    `DELETE FROM memory_embeddings
     WHERE source_type = $1
       AND source_id = $2
       AND model = $3`,
    [input.sourceType, input.sourceId, input.embeddingProvider.model]
  );
  for (const [index, embedding] of embeddings.entries()) {
    await input.db.query(
      `INSERT INTO memory_embeddings (
         project_id, source_type, source_id, chunk_index, content_hash, content,
         model, dimensions, embedding, metadata
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::vector, $10)
       ON CONFLICT (source_type, source_id, chunk_index, model) DO UPDATE
         SET content_hash = EXCLUDED.content_hash,
             content = EXCLUDED.content,
             dimensions = EXCLUDED.dimensions,
             embedding = EXCLUDED.embedding,
             metadata = EXCLUDED.metadata,
             updated_at = now()`,
      [
        input.projectId,
        input.sourceType,
        input.sourceId,
        index,
        hashSemanticContent(chunks[index]!),
        chunks[index]!,
        input.embeddingProvider.model,
        input.embeddingProvider.dimensions,
        vectorLiteral(embedding),
        JSON.stringify(input.metadata ?? {}),
      ]
    );
  }
  return chunks.length;
}

export async function indexTaskSemanticMemory(input: {
  db: Db;
  task: Task;
  embeddingProvider: EmbeddingProvider;
}): Promise<number> {
  return replaceEmbeddings({
    db: input.db,
    projectId: input.task.projectId,
    sourceType: 'task',
    sourceId: input.task.id,
    content: renderTaskSearchContent(input.task),
    metadata: { taskKey: input.task.key, state: input.task.state },
    embeddingProvider: input.embeddingProvider,
  });
}

export async function indexDocumentationSemanticMemory(input: {
  db: Db;
  projectId: string;
  documentId: string;
  title: string;
  bodyMarkdown: string;
  embeddingProvider: EmbeddingProvider;
}): Promise<number> {
  return replaceEmbeddings({
    db: input.db,
    projectId: input.projectId,
    sourceType: 'documentation_document',
    sourceId: input.documentId,
    content: renderDocumentationSearchContent(input),
    metadata: { title: input.title },
    embeddingProvider: input.embeddingProvider,
  });
}

export async function enqueueSemanticMemoryIndexJob(input: {
  db: Db;
  projectId: string;
  sourceType: SemanticMemorySourceType;
  sourceId: string;
  reason?: string;
}): Promise<SemanticMemoryIndexJob> {
  const res = await input.db.query<SemanticMemoryIndexJobRow>(
    `INSERT INTO memory_embedding_jobs (project_id, source_type, source_id, reason)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (project_id, source_type, source_id) DO UPDATE
       SET reason = EXCLUDED.reason,
           status = 'pending',
           attempts = 0,
           next_attempt_at = now(),
           last_error = NULL,
           updated_at = now()
     RETURNING *`,
    [input.projectId, input.sourceType, input.sourceId, input.reason ?? 'changed']
  );
  return rowToSemanticMemoryJob(res.rows[0]!);
}

export async function claimSemanticMemoryIndexJobs(
  db: Db,
  limit = 10
): Promise<SemanticMemoryIndexJob[]> {
  const res = await db.query<SemanticMemoryIndexJobRow>(
    `WITH selected AS (
       SELECT id
       FROM memory_embedding_jobs
       WHERE attempts < $1
         AND (
           (status in ('pending', 'failed') AND next_attempt_at <= now())
           OR (status = 'running' AND updated_at < now() - interval '${OUTBOX_STALE_RUNNING_INTERVAL}')
         )
       ORDER BY created_at
       FOR UPDATE SKIP LOCKED
       LIMIT $2
     )
     UPDATE memory_embedding_jobs j
     SET status = 'running',
         attempts = attempts + 1,
         updated_at = now()
     FROM selected
     WHERE j.id = selected.id
     RETURNING j.*`,
    [MAX_SEMANTIC_MEMORY_JOB_ATTEMPTS, Math.min(Math.max(limit, 1), 100)]
  );
  return res.rows.map(rowToSemanticMemoryJob);
}

async function markSemanticMemoryIndexJobSucceeded(db: Db, jobId: string): Promise<void> {
  await db.query(
    `UPDATE memory_embedding_jobs
     SET status = 'succeeded',
         last_error = NULL,
         updated_at = now()
     WHERE id = $1`,
    [jobId]
  );
}

async function markSemanticMemoryIndexJobFailed(db: Db, jobId: string, error: string): Promise<void> {
  await db.query(
    `UPDATE memory_embedding_jobs
     SET status = 'failed',
         last_error = $2,
         next_attempt_at = now() + interval '${SEMANTIC_MEMORY_RETRY_DELAY}',
         updated_at = now()
     WHERE id = $1`,
    [jobId, error]
  );
}

async function deleteSemanticMemorySource(
  db: Db,
  sourceType: SemanticMemorySourceType,
  sourceId: string
): Promise<void> {
  await db.query(
    `DELETE FROM memory_embeddings WHERE source_type = $1 AND source_id = $2`,
    [sourceType, sourceId]
  );
}

function rowToTask(row: TaskSemanticSourceRow): Task {
  return {
    id: row.id,
    projectId: row.project_id,
    key: row.key,
    title: row.title,
    description: row.description,
    state: row.state,
    metadata: row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
      ? row.metadata as Record<string, unknown>
      : {},
    externalProvider: row.external_provider,
    externalId: row.external_id,
    externalDeletedAt: row.external_deleted_at,
    claimedBy: row.claimed_by,
    leaseExpiresAt: row.lease_expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function processTaskSemanticMemoryJob(input: {
  db: Db;
  job: SemanticMemoryIndexJob;
  embeddingProvider: EmbeddingProvider;
}): Promise<number | null> {
  const res = await input.db.query<TaskSemanticSourceRow>(
    `SELECT *
     FROM tasks
     WHERE id = $1 AND external_deleted_at IS NULL`,
    [input.job.sourceId]
  );
  const row = res.rows[0];
  if (!row) return null;
  return indexTaskSemanticMemory({
    db: input.db,
    task: rowToTask(row),
    embeddingProvider: input.embeddingProvider,
  });
}

async function processDocumentationSemanticMemoryJob(input: {
  db: Db;
  job: SemanticMemoryIndexJob;
  embeddingProvider: EmbeddingProvider;
}): Promise<number | null> {
  const res = await input.db.query<DocumentationSemanticSourceRow>(
    `SELECT id, project_id, title, body_markdown
     FROM documentation_documents
     WHERE id = $1 AND deleted_at IS NULL`,
    [input.job.sourceId]
  );
  const row = res.rows[0];
  if (!row) return null;
  return indexDocumentationSemanticMemory({
    db: input.db,
    projectId: row.project_id,
    documentId: row.id,
    title: row.title,
    bodyMarkdown: row.body_markdown,
    embeddingProvider: input.embeddingProvider,
  });
}

export async function processSemanticMemoryIndexJob(input: {
  db: Db;
  job: SemanticMemoryIndexJob;
  embeddingProvider: EmbeddingProvider;
}): Promise<'indexed' | 'deleted'> {
  try {
    const count = input.job.sourceType === 'task'
      ? await processTaskSemanticMemoryJob(input)
      : await processDocumentationSemanticMemoryJob(input);
    if (count === null) {
      await deleteSemanticMemorySource(input.db, input.job.sourceType, input.job.sourceId);
      await markSemanticMemoryIndexJobSucceeded(input.db, input.job.id);
      return 'deleted';
    }
    await markSemanticMemoryIndexJobSucceeded(input.db, input.job.id);
    return 'indexed';
  } catch (err) {
    await markSemanticMemoryIndexJobFailed(input.db, input.job.id, err instanceof Error ? err.message : String(err));
    throw err;
  }
}

export async function processSemanticMemoryIndexJobs(input: {
  db: Db;
  embeddingProvider: EmbeddingProvider | null;
  limit?: number;
}): Promise<SemanticMemoryIndexResult> {
  const result: SemanticMemoryIndexResult = { indexed: 0, deleted: 0, failed: 0, skipped: 0 };
  if (!input.embeddingProvider) {
    result.skipped = 1;
    return result;
  }
  const jobs = await claimSemanticMemoryIndexJobs(input.db, input.limit);
  for (const job of jobs) {
    try {
      const status = await processSemanticMemoryIndexJob({
        db: input.db,
        job,
        embeddingProvider: input.embeddingProvider,
      });
      result[status] += 1;
    } catch {
      result.failed += 1;
    }
  }
  return result;
}

export async function searchDocumentationSemantically(
  db: Db,
  projectId: string,
  input: { query: string; limit: number; embeddingProvider: EmbeddingProvider }
): Promise<DocumentationSearchResult[]> {
  const [queryEmbedding] = await input.embeddingProvider.embed({ texts: [input.query] });
  if (!queryEmbedding) return [];
  const res = await db.query<DocumentationSemanticRow>(
    `WITH ranked AS (
       SELECT DISTINCT ON (d.id)
              d.id,
              d.title,
              d.url,
              d.space_key,
              d.body_markdown,
              (1 - (me.embedding <=> $3::vector))::float AS score,
              d.updated_at
       FROM memory_embeddings me
       JOIN documentation_documents d ON d.id = me.source_id
       WHERE me.project_id = $1
         AND me.source_type = 'documentation_document'
         AND me.model = $4
         AND me.dimensions = $5
         AND d.deleted_at IS NULL
       ORDER BY d.id, me.embedding <=> $3::vector
     )
     SELECT id, title, url, space_key, body_markdown, score
     FROM ranked
     ORDER BY score DESC, updated_at DESC
     LIMIT $2`,
    [
      projectId,
      input.limit,
      vectorLiteral(queryEmbedding),
      input.embeddingProvider.model,
      input.embeddingProvider.dimensions,
    ]
  );
  return res.rows.map(row => ({
    id: row.id,
    title: row.title,
    url: row.url,
    spaceKey: row.space_key,
    score: Number(row.score),
    content: row.body_markdown,
  }));
}

function doneStateFromConfig(config: unknown): string {
  return config !== null
    && typeof config === 'object'
    && !Array.isArray(config)
    && typeof (config as Record<string, unknown>)['doneState'] === 'string'
    && String((config as Record<string, unknown>)['doneState']).trim()
    ? String((config as Record<string, unknown>)['doneState'])
    : 'done';
}

function queryPatterns(query: string): string[] {
  const terms = query
    .split(/[^a-zA-Z0-9áéíóúüñÁÉÍÓÚÜÑ]+/)
    .filter(term => term.length > 2)
    .slice(0, 12);
  return terms.length > 0 ? terms.map(term => `%${term}%`) : ['%%'];
}

async function latestContextDocs(db: Db, taskId: string): Promise<ContextDoc[]> {
  const res = await db.query<ContextDocRow>(
    `SELECT name, version, content, created_by, created_at
     FROM context_docs
     WHERE task_id = $1
       AND version = (
         SELECT max(version)
         FROM context_docs latest
         WHERE latest.task_id = context_docs.task_id
           AND latest.name = context_docs.name
       )
     ORDER BY name`,
    [taskId]
  );
  return res.rows.map(row => ({
    name: row.name,
    version: row.version,
    content: row.content,
    createdBy: row.created_by,
    createdAt: row.created_at,
  }));
}

function renderSimilarTask(row: SimilarTaskRow, docs: ContextDoc[]): string {
  const lines = [
    `Task: ${row.key}`,
    `State: ${row.state}`,
    `Updated: ${row.updated_at.toISOString()}`,
    '',
    row.description || 'No description.',
  ];
  if (docs.length > 0) {
    lines.push('', 'Context docs:');
    for (const doc of docs) {
      lines.push('', `## ${doc.name} v${doc.version}`, doc.content);
    }
  }
  return lines.join('\n');
}

async function rowsToTaskEvidence(db: Db, rows: SimilarTaskRow[]): Promise<ContextEvidence[]> {
  const evidence: ContextEvidence[] = [];
  for (const row of rows) {
    const docs = await latestContextDocs(db, row.id);
    evidence.push({
      sourceKey: 'similar_tasks',
      provider: 'agentboard-context',
      kind: 'task',
      id: row.id,
      title: `${row.key}: ${row.title}`,
      content: renderSimilarTask(row, docs),
      score: row.score,
      metadata: {
        taskKey: row.key,
        state: row.state,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString(),
        contextDocNames: docs.map(doc => doc.name),
      },
    });
  }
  return evidence;
}

export async function findSimilarTasksByText(input: {
  db: Db;
  task: Task;
  query: string;
  limit: number;
}): Promise<ContextEvidence[]> {
  const workflowRes = await input.db.query<{ config: unknown }>(
    'SELECT config FROM project_workflow WHERE project_id = $1',
    [input.task.projectId]
  );
  const doneState = doneStateFromConfig(workflowRes.rows[0]?.config);
  const patterns = queryPatterns(input.query);

  const matched = await input.db.query<SimilarTaskRow>(
    `SELECT id, key, title, description, state, created_at, updated_at,
            CASE
              WHEN title ILIKE ANY($4) THEN 1::float
              WHEN description ILIKE ANY($4) THEN 0.5::float
              ELSE 0.01::float
            END AS score
     FROM tasks
     WHERE project_id = $1
       AND id <> $2
       AND state = $3
       AND external_deleted_at IS NULL
       AND (title ILIKE ANY($4) OR description ILIKE ANY($4))
     ORDER BY score DESC, updated_at DESC
     LIMIT $5`,
    [input.task.projectId, input.task.id, doneState, patterns, input.limit]
  );

  const rows = matched.rows.length > 0
    ? matched.rows
    : (await input.db.query<SimilarTaskRow>(
      `SELECT id, key, title, description, state, created_at, updated_at, 0.01::float AS score
       FROM tasks
       WHERE project_id = $1
         AND id <> $2
         AND state = $3
         AND external_deleted_at IS NULL
       ORDER BY updated_at DESC
       LIMIT $4`,
      [input.task.projectId, input.task.id, doneState, input.limit]
    )).rows;

  return rowsToTaskEvidence(input.db, rows);
}

export async function findSimilarTasksSemantically(input: {
  db: Db;
  task: Task;
  query: string;
  limit: number;
  embeddingProvider: EmbeddingProvider;
}): Promise<ContextEvidence[]> {
  const workflowRes = await input.db.query<{ config: unknown }>(
    'SELECT config FROM project_workflow WHERE project_id = $1',
    [input.task.projectId]
  );
  const doneState = doneStateFromConfig(workflowRes.rows[0]?.config);
  const [queryEmbedding] = await input.embeddingProvider.embed({ texts: [input.query] });
  if (!queryEmbedding) return [];

  const matched = await input.db.query<SimilarTaskRow>(
    `WITH ranked AS (
       SELECT DISTINCT ON (t.id)
              t.id,
              t.key,
              t.title,
              t.description,
              t.state,
              t.created_at,
              t.updated_at,
              (1 - (me.embedding <=> $5::vector))::float AS score
       FROM memory_embeddings me
       JOIN tasks t ON t.id = me.source_id
       WHERE me.project_id = $1
         AND me.source_type = 'task'
         AND me.model = $6
         AND me.dimensions = $7
         AND t.id <> $2
         AND t.state = $3
         AND t.external_deleted_at IS NULL
       ORDER BY t.id, me.embedding <=> $5::vector
     )
     SELECT id, key, title, description, state, created_at, updated_at, score
     FROM ranked
     ORDER BY score DESC, updated_at DESC
     LIMIT $4`,
    [
      input.task.projectId,
      input.task.id,
      doneState,
      input.limit,
      vectorLiteral(queryEmbedding),
      input.embeddingProvider.model,
      input.embeddingProvider.dimensions,
    ]
  );
  return rowsToTaskEvidence(input.db, matched.rows);
}
