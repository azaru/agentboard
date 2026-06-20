-- Project-scoped documentation store and publication outbox.

create table documentation_documents (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  integration_id uuid not null references project_integrations(id) on delete cascade,
  external_id text not null,
  space_key text not null,
  title text not null,
  url text not null,
  labels jsonb not null default '[]'::jsonb,
  version_number int not null default 0,
  source_updated_at timestamptz,
  body_storage text not null default '',
  body_markdown text not null default '',
  search_vector tsvector generated always as (
    to_tsvector('english', coalesce(title, '') || ' ' || coalesce(body_markdown, ''))
  ) stored,
  metadata jsonb not null default '{}'::jsonb,
  deleted_at timestamptz,
  publish_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (integration_id, external_id)
);

create index documentation_documents_project_active_idx
  on documentation_documents (project_id, updated_at desc)
  where deleted_at is null;

create index documentation_documents_search_idx
  on documentation_documents using gin (search_vector);

create unique index documentation_documents_publish_key_idx
  on documentation_documents (project_id, publish_key)
  where publish_key is not null;

create table documentation_sync_state (
  integration_id uuid primary key references project_integrations(id) on delete cascade,
  cursor text,
  last_synced_at timestamptz,
  last_source_updated_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table documentation_publish_jobs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  integration_id uuid not null references project_integrations(id) on delete cascade,
  run_id uuid references runs(id) on delete set null,
  task_id uuid references tasks(id) on delete set null,
  artifact_name text not null,
  artifact_content text not null,
  artifact_mime_type text,
  publish_key text not null,
  title text not null,
  space_key text not null,
  parent_id text,
  labels jsonb not null default '[]'::jsonb,
  status text not null default 'pending' check (status in ('pending', 'running', 'succeeded', 'failed')),
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error text,
  confluence_page_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index documentation_publish_jobs_pending_idx
  on documentation_publish_jobs (integration_id, next_attempt_at, created_at)
  where status in ('pending', 'failed');

create index documentation_publish_jobs_run_idx
  on documentation_publish_jobs (run_id);
