-- AgentBoard initial schema. Postgres only.

create table boards (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  config jsonb not null default '{}'::jsonb,
  config_yaml text not null default '',
  next_task_seq int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table tasks (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references boards(id),
  key text not null unique,
  title text not null,
  description text not null default '',
  state text not null,
  external_provider text,
  external_id text,
  claimed_by text,
  lease_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (external_provider, external_id)
);
create index tasks_board_state_idx on tasks (board_id, state);

create table events (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null default now(),
  type text not null,
  board_id uuid,
  task_id uuid,
  run_id uuid,
  actor text not null default 'system',
  payload jsonb not null default '{}'::jsonb
);
create index events_task_idx on events (task_id);
create index events_type_idx on events (type);

create table runs (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references tasks(id),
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
  task_id uuid not null references tasks(id),
  name text not null,
  version int not null,
  content text not null,
  created_by text not null,
  created_at timestamptz not null default now(),
  unique (task_id, name, version)
);

create table comments (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references tasks(id),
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
  created_at timestamptz not null default now()
);

create table processed_webhooks (
  provider text not null,
  delivery_id text not null,
  processed_at timestamptz not null default now(),
  primary key (provider, delivery_id)
);
