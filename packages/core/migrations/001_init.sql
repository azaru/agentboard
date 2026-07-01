-- AgentBoard project-native initial schema. Postgres only.

create table organizations (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into organizations (slug, name)
values ('default', 'Default Organization')
on conflict (slug) do nothing;

create table projects (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  name text not null,
  slug text not null,
  template_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, name),
  unique (organization_id, slug)
);

create index projects_org_idx on projects (organization_id);

create table project_workflow (
  project_id uuid primary key references projects(id) on delete cascade,
  config jsonb not null default '{}'::jsonb,
  config_yaml text not null default '',
  next_task_seq int not null default 0,
  updated_at timestamptz not null default now()
);

create table project_integrations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  provider text not null,
  name text not null,
  config jsonb not null default '{}'::jsonb,
  credentials_ref text,
  credentials_ciphertext text,
  credentials_iv text,
  credentials_tag text,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, provider, name)
);

create index project_integrations_project_idx on project_integrations (project_id);
create index project_integrations_provider_idx on project_integrations (provider);

create table tasks (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  key text not null,
  title text not null,
  description text not null default '',
  state text not null,
  external_provider text,
  external_id text,
  external_deleted_at timestamptz,
  claimed_by text,
  lease_expires_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, key)
);

create index tasks_project_state_idx on tasks (project_id, state);
create index tasks_active_project_state_idx
  on tasks (project_id, state)
  where external_deleted_at is null;
create unique index tasks_project_external_provider_external_id_idx
  on tasks (project_id, external_provider, external_id)
  where external_provider is not null and external_id is not null;

create table events (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null default now(),
  type text not null,
  project_id uuid references projects(id) on delete cascade,
  task_id uuid,
  run_id uuid,
  actor text not null default 'system',
  payload jsonb not null default '{}'::jsonb
);

create index events_project_idx on events (project_id);
create index events_task_idx on events (task_id);
create index events_type_idx on events (type);

create table runs (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references tasks(id) on delete cascade,
  workflow text not null,
  dedup_key text unique,
  status text not null default 'pending',
  worker text,
  workflow_config jsonb not null default '{}'::jsonb,
  output jsonb not null default '{}'::jsonb,
  error text,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now()
);

create index runs_task_idx on runs (task_id);
create index runs_status_idx on runs (status);

create table context_docs (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references tasks(id) on delete cascade,
  name text not null,
  version int not null,
  content text not null,
  created_by text not null,
  created_at timestamptz not null default now(),
  unique (task_id, name, version)
);

create table comments (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references tasks(id) on delete cascade,
  author text not null,
  body text not null,
  external_id text,
  created_at timestamptz not null default now(),
  unique (task_id, external_id)
);

create table api_keys (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  token_hash text not null unique,
  role text not null check (role in ('admin', 'worker', 'adapter')),
  organization_id uuid references organizations(id),
  project_id uuid references projects(id),
  created_at timestamptz not null default now()
);

create table processed_webhooks (
  provider text not null,
  delivery_id text not null,
  processed_at timestamptz not null default now(),
  primary key (provider, delivery_id)
);
