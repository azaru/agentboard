-- Semantic memory embeddings stored in Postgres via pgvector.
-- Indexing is asynchronous: task/doc writes enqueue retryable jobs and workers
-- compute embeddings through the configured BYO provider.

create extension if not exists vector;

create table memory_embeddings (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  source_type text not null check (source_type in ('documentation_document', 'task')),
  source_id uuid not null,
  chunk_index int not null check (chunk_index >= 0),
  content_hash text not null,
  content text not null,
  model text not null,
  dimensions int not null check (dimensions > 0),
  embedding vector not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (source_type, source_id, chunk_index, model)
);

create index memory_embeddings_project_source_idx
  on memory_embeddings (project_id, source_type, source_id, model);

create index memory_embeddings_project_model_idx
  on memory_embeddings (project_id, source_type, model, dimensions);

create table memory_embedding_jobs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  source_type text not null check (source_type in ('documentation_document', 'task')),
  source_id uuid not null,
  reason text not null default 'changed',
  status text not null default 'pending' check (status in ('pending', 'running', 'succeeded', 'failed')),
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, source_type, source_id)
);

create index memory_embedding_jobs_pending_idx
  on memory_embedding_jobs (next_attempt_at, created_at)
  where status in ('pending', 'failed');
