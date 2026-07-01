import { describe, expect, it, vi } from 'vitest';
import {
  type EmbeddingProvider,
  type Task,
} from './index.js';
import {
  chunkSemanticText,
  findSimilarTasksSemantically,
  indexTaskSemanticMemory,
  processSemanticMemoryIndexJob,
  processSemanticMemoryIndexJobs,
  searchDocumentationSemantically,
  searchDocumentation,
  upsertDocumentationDocument,
} from './infra.js';
import type { Db } from './types.js';

const fakeProvider: EmbeddingProvider = {
  model: 'fake-embedding-model',
  dimensions: 3,
  embed: vi.fn(async ({ texts }) => texts.map(() => [0.1, 0.2, 0.3])),
};

describe('semantic memory', () => {
  it('chunks long content with bounded overlap', () => {
    const chunks = chunkSemanticText(Array.from({ length: 80 }, (_, index) => `word${index}`).join(' '), {
      maxChars: 100,
      overlapChars: 10,
    });

    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every(chunk => chunk.length <= 100)).toBe(true);
  });

  it('indexes task memory chunks using the configured provider', async () => {
    const query = vi.fn(async () => ({ rows: [], rowCount: 0 }));
    const db = { query } as unknown as Db;

    const count = await indexTaskSemanticMemory({
      db,
      task: task(),
      embeddingProvider: fakeProvider,
    });

    expect(count).toBe(1);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('DELETE FROM memory_embeddings'),
      ['task', 'task-1', 'fake-embedding-model']
    );
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO memory_embeddings'),
      expect.arrayContaining([
        'project-1',
        'task',
        'task-1',
        0,
        expect.any(String),
        expect.stringContaining('OAuth login fails'),
        'fake-embedding-model',
        3,
        '[0.1,0.2,0.3]',
      ])
    );
  });

  it('processes an index job with a fake provider outside the write path', async () => {
    const now = new Date('2026-06-25T10:00:00Z');
    const query = vi.fn()
      .mockResolvedValueOnce({
        rows: [taskRow({
          created_at: now,
          updated_at: now,
        })],
      })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 });
    const db = { query } as unknown as Db;

    const result = await processSemanticMemoryIndexJob({
      db,
      job: semanticJob(),
      embeddingProvider: fakeProvider,
    });

    expect(result).toBe('indexed');
    expect(fakeProvider.embed).toHaveBeenCalledWith({
      texts: [expect.stringContaining('OAuth login fails')],
    });
    expect(query.mock.calls[1]?.[0]).toContain('DELETE FROM memory_embeddings');
    expect(query.mock.calls[2]?.[0]).toContain('INSERT INTO memory_embeddings');
    expect(query.mock.calls[3]?.[0]).toContain("SET status = 'succeeded'");
  });

  it('does not claim semantic memory jobs when no provider is configured', async () => {
    const query = vi.fn();
    const db = { query } as unknown as Db;

    const result = await processSemanticMemoryIndexJobs({
      db,
      embeddingProvider: null,
    });

    expect(result).toEqual({ indexed: 0, deleted: 0, failed: 0, skipped: 1 });
    expect(query).not.toHaveBeenCalled();
  });

  it('marks provider failures retryable without deleting existing embeddings', async () => {
    const now = new Date('2026-06-25T10:00:00Z');
    const failingProvider: EmbeddingProvider = {
      model: 'fake-embedding-model',
      dimensions: 3,
      embed: vi.fn(async () => {
        throw new Error('provider unavailable');
      }),
    };
    const query = vi.fn()
      .mockResolvedValueOnce({
        rows: [taskRow({
          created_at: now,
          updated_at: now,
        })],
      })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 });
    const db = { query } as unknown as Db;

    await expect(processSemanticMemoryIndexJob({
      db,
      job: semanticJob(),
      embeddingProvider: failingProvider,
    })).rejects.toThrow('provider unavailable');

    expect(query.mock.calls.some(call => String(call[0]).includes('DELETE FROM memory_embeddings'))).toBe(false);
    expect(query.mock.calls[1]?.[0]).toContain("SET status = 'failed'");
  });

  it('deletes stale embeddings when source content becomes empty', async () => {
    const query = vi.fn(async () => ({ rows: [], rowCount: 1 }));
    const provider: EmbeddingProvider = {
      model: 'fake-embedding-model',
      dimensions: 3,
      embed: vi.fn(async () => [[0.1, 0.2, 0.3]]),
    };
    const db = { query } as unknown as Db;

    const count = await indexTaskSemanticMemory({
      db,
      task: task({ title: '', description: '' }),
      embeddingProvider: provider,
    });

    expect(count).toBe(0);
    expect(provider.embed).not.toHaveBeenCalled();
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('DELETE FROM memory_embeddings'),
      ['task', 'task-1', 'fake-embedding-model']
    );
  });

  it('upserts documentation and only enqueues semantic indexing inline', async () => {
    const now = new Date('2026-06-25T10:00:00Z');
    const query = vi.fn()
      .mockResolvedValueOnce({
        rows: [{
          id: 'doc-1',
          project_id: 'project-1',
          integration_id: 'integration-1',
          external_id: 'ext-1',
          space_key: 'ENG',
          title: 'Auth runbook',
          url: 'https://docs/auth',
          labels: [],
          version_number: 1,
          source_updated_at: null,
          body_storage: '',
          body_markdown: 'OAuth callback troubleshooting',
          metadata: {},
          deleted_at: null,
          publish_key: null,
          created_at: now,
          updated_at: now,
        }],
      })
      .mockResolvedValueOnce({ rows: [semanticJobRow({ source_type: 'documentation_document', source_id: 'doc-1' })] });
    const db = { query } as unknown as Db;

    await upsertDocumentationDocument(db, {
      projectId: 'project-1',
      integrationId: 'integration-1',
      externalId: 'ext-1',
      spaceKey: 'ENG',
      title: 'Auth runbook',
      url: 'https://docs/auth',
      bodyMarkdown: 'OAuth callback troubleshooting',
    });

    expect(query.mock.calls[1]?.[0]).toContain('INSERT INTO memory_embedding_jobs');
    expect(fakeProvider.embed).not.toHaveBeenCalledWith({
      texts: [expect.stringContaining('OAuth callback troubleshooting')],
    });
  });

  it('searches documentation via pgvector distance when embeddings exist', async () => {
    const now = new Date('2026-06-25T10:00:00Z');
    const query = vi.fn(async () => ({
      rows: [{
        id: 'doc-1',
        title: 'Auth runbook',
        url: 'https://docs/auth',
        space_key: 'ENG',
        body_markdown: 'OAuth callback troubleshooting',
        score: 0.91,
        updated_at: now,
      }],
    }));
    const db = { query } as unknown as Db;

    const results = await searchDocumentationSemantically(db, 'project-1', {
      query: 'login redirect failure',
      limit: 5,
      embeddingProvider: fakeProvider,
    });

    expect(results).toEqual([{
      id: 'doc-1',
      title: 'Auth runbook',
      url: 'https://docs/auth',
      spaceKey: 'ENG',
      score: 0.91,
      content: 'OAuth callback troubleshooting',
    }]);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('me.embedding <=> $3::vector'),
      ['project-1', 5, '[0.1,0.2,0.3]', 'fake-embedding-model', 3]
    );
  });

  it('falls back to lexical documentation search when semantic search has no rows', async () => {
    const now = new Date('2026-06-25T10:00:00Z');
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [{ id: 'project-1' }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{
          id: 'doc-1',
          project_id: 'project-1',
          integration_id: 'integration-1',
          external_id: 'ext-1',
          space_key: 'ENG',
          title: 'Auth runbook',
          url: 'https://docs/auth',
          labels: [],
          version_number: 1,
          source_updated_at: null,
          body_storage: '',
          body_markdown: 'OAuth callback troubleshooting',
          metadata: {},
          deleted_at: null,
          publish_key: null,
          created_at: now,
          updated_at: now,
          score: 0.01,
        }],
      });
    const db = { query } as unknown as Db;

    const results = await searchDocumentation(db, 'project-slug', {
      query: 'OAuth callback',
      limit: 5,
      embeddingProvider: fakeProvider,
    });

    expect(results[0]?.id).toBe('doc-1');
    expect(query.mock.calls[3]?.[0]).toContain('ILIKE ANY');
  });

  it('falls back to lexical documentation search when the provider fails', async () => {
    const failingProvider: EmbeddingProvider = {
      model: 'fake-embedding-model',
      dimensions: 3,
      embed: vi.fn(async () => {
        throw new Error('provider unavailable');
      }),
    };
    const now = new Date('2026-06-25T10:00:00Z');
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [{ id: 'project-1' }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{
          id: 'doc-1',
          project_id: 'project-1',
          integration_id: 'integration-1',
          external_id: 'ext-1',
          space_key: 'ENG',
          title: 'Auth runbook',
          url: 'https://docs/auth',
          labels: [],
          version_number: 1,
          source_updated_at: null,
          body_storage: '',
          body_markdown: 'OAuth callback troubleshooting',
          metadata: {},
          deleted_at: null,
          publish_key: null,
          created_at: now,
          updated_at: now,
          score: 0.01,
        }],
      });
    const db = { query } as unknown as Db;

    const results = await searchDocumentation(db, 'project-slug', {
      query: 'OAuth callback',
      limit: 5,
      embeddingProvider: failingProvider,
    });

    expect(results[0]?.id).toBe('doc-1');
    expect(query.mock.calls[2]?.[0]).toContain('ILIKE ANY');
  });

  it('finds similar done tasks using pgvector distance', async () => {
    const now = new Date('2026-06-25T10:00:00Z');
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [{ config: { doneState: 'done' } }] })
      .mockResolvedValueOnce({
        rows: [{
          id: 'task-2',
          key: '2',
          title: 'Fix OAuth callback',
          description: 'OAuth callback troubleshooting',
          state: 'done',
          created_at: now,
          updated_at: now,
          score: 0.93,
        }],
      })
      .mockResolvedValueOnce({ rows: [] });
    const db = { query } as unknown as Db;

    const evidence = await findSimilarTasksSemantically({
      db,
      task: task(),
      query: 'login redirect failure',
      limit: 3,
      embeddingProvider: fakeProvider,
    });

    expect(evidence[0]).toMatchObject({
      sourceKey: 'similar_tasks',
      kind: 'task',
      id: 'task-2',
      title: '2: Fix OAuth callback',
      score: 0.93,
    });
    expect(query.mock.calls[1]?.[0]).toContain('me.embedding <=> $5::vector');
  });
});

function task(overrides: Partial<Task> = {}): Task {
  const now = new Date('2026-06-25T10:00:00Z');
  return {
    id: 'task-1',
    projectId: 'project-1',
    key: '1',
    title: 'OAuth login fails',
    description: 'Users see a redirect loop after callback.',
    state: 'ready',
    externalProvider: null,
    externalId: null,
    externalDeletedAt: null,
    claimedBy: null,
    leaseExpiresAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
    metadata: overrides.metadata ?? {},
  };
}

function taskRow(overrides: Partial<{
  id: string;
  project_id: string;
  key: string;
  title: string;
  description: string;
  state: string;
  external_provider: string | null;
  external_id: string | null;
  external_deleted_at: Date | null;
  claimed_by: string | null;
  lease_expires_at: Date | null;
  created_at: Date;
  updated_at: Date;
}> = {}) {
  const now = new Date('2026-06-25T10:00:00Z');
  return {
    id: 'task-1',
    project_id: 'project-1',
    key: '1',
    title: 'OAuth login fails',
    description: 'Users see a redirect loop after callback.',
    state: 'ready',
    external_provider: null,
    external_id: null,
    external_deleted_at: null,
    claimed_by: null,
    lease_expires_at: null,
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

function semanticJob(overrides: Partial<{
  id: string;
  projectId: string;
  sourceType: 'task' | 'documentation_document';
  sourceId: string;
  reason: string;
  status: 'pending' | 'running' | 'succeeded' | 'failed';
  attempts: number;
  nextAttemptAt: Date;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
}> = {}) {
  const now = new Date('2026-06-25T10:00:00Z');
  return {
    id: 'job-1',
    projectId: 'project-1',
    sourceType: 'task' as const,
    sourceId: 'task-1',
    reason: 'task.created',
    status: 'running' as const,
    attempts: 1,
    nextAttemptAt: now,
    lastError: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function semanticJobRow(overrides: Partial<{
  id: string;
  project_id: string;
  source_type: 'task' | 'documentation_document';
  source_id: string;
  reason: string;
  status: 'pending' | 'running' | 'succeeded' | 'failed';
  attempts: number;
  next_attempt_at: Date;
  last_error: string | null;
  created_at: Date;
  updated_at: Date;
}> = {}) {
  const now = new Date('2026-06-25T10:00:00Z');
  return {
    id: 'job-1',
    project_id: 'project-1',
    source_type: 'task' as const,
    source_id: 'task-1',
    reason: 'task.created',
    status: 'running' as const,
    attempts: 1,
    next_attempt_at: now,
    last_error: null,
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}
