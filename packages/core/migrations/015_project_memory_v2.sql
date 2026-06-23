-- Project Memory V2: Confluence-synced ADRs, sync issues, and run evidence snapshots.

alter table design_decisions
  add column integration_id uuid references project_integrations(id) on delete set null,
  add column external_id text,
  add column source_url text,
  add column source_version_number int,
  add column source_updated_at timestamptz,
  add column last_synced_at timestamptz,
  add column content_hash text,
  add column deleted_at timestamptz;

create unique index design_decisions_source_idx
  on design_decisions (integration_id, external_id)
  where integration_id is not null and external_id is not null;

create index design_decisions_project_active_status_idx
  on design_decisions (project_id, status, updated_at desc)
  where deleted_at is null;

create table documentation_sync_issues (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  integration_id uuid not null references project_integrations(id) on delete cascade,
  external_id text not null,
  source_type text not null check (source_type in ('documentation', 'decision')),
  severity text not null check (severity in ('warning', 'error')),
  message text not null,
  details jsonb not null default '{}'::jsonb,
  last_seen_at timestamptz not null default now(),
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (integration_id, external_id, source_type)
);

create index documentation_sync_issues_project_current_idx
  on documentation_sync_issues (project_id, last_seen_at desc)
  where resolved_at is null;

create table run_context_evidence_snapshots (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  run_id uuid not null references runs(id) on delete cascade,
  task_id uuid not null references tasks(id) on delete cascade,
  source_keys jsonb not null default '[]'::jsonb,
  evidence jsonb not null default '[]'::jsonb,
  documentation jsonb not null default '[]'::jsonb,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (run_id)
);

create index run_context_evidence_snapshots_project_created_idx
  on run_context_evidence_snapshots (project_id, created_at desc);
