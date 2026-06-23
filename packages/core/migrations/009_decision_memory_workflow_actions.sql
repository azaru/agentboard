-- Decision memory, context evidence cache, and workflow action audit.

create table design_decisions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  key text not null,
  title text not null,
  status text not null default 'proposed'
    check (status in ('proposed', 'accepted', 'superseded', 'deprecated')),
  decision_type text not null
    check (decision_type in ('product', 'architecture', 'workflow', 'adapter', 'security', 'operations')),
  area_keys jsonb not null default '[]'::jsonb,
  context text not null default '',
  decision text not null default '',
  consequences text not null default '',
  constraints text not null default '',
  supersedes_key text,
  source_links jsonb not null default '[]'::jsonb,
  confluence_publish_key text,
  decided_at timestamptz,
  last_verified_at timestamptz,
  created_by text not null default 'system',
  updated_by text not null default 'system',
  search_vector tsvector generated always as (
    to_tsvector(
      'english',
      coalesce(key, '') || ' ' ||
      coalesce(title, '') || ' ' ||
      coalesce(context, '') || ' ' ||
      coalesce(decision, '') || ' ' ||
      coalesce(consequences, '') || ' ' ||
      coalesce(constraints, '')
    )
  ) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, key)
);

create index design_decisions_project_status_idx
  on design_decisions (project_id, status, updated_at desc);

create index design_decisions_area_keys_idx
  on design_decisions using gin (area_keys);

create index design_decisions_search_idx
  on design_decisions using gin (search_vector);

create table context_evidence_cache (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  source_key text not null,
  subject_type text not null,
  subject_id text not null,
  provider text not null,
  content_hash text not null,
  evidence jsonb not null default '[]'::jsonb,
  expires_at timestamptz not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, source_key, subject_type, subject_id, provider)
);

create index context_evidence_cache_lookup_idx
  on context_evidence_cache (project_id, source_key, subject_type, subject_id, provider, expires_at);

create table workflow_action_runs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  task_id uuid references tasks(id) on delete set null,
  run_id uuid references runs(id) on delete set null,
  state text not null,
  action_type text not null,
  status text not null default 'pending'
    check (status in ('pending', 'running', 'succeeded', 'failed', 'skipped')),
  input jsonb not null default '{}'::jsonb,
  output jsonb not null default '{}'::jsonb,
  error text,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index workflow_action_runs_project_idx
  on workflow_action_runs (project_id, created_at desc);

create index workflow_action_runs_run_idx
  on workflow_action_runs (run_id, created_at desc);
