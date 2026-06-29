-- Retryable outbox for moving external work items after AgentBoard state changes.

create table work_item_transition_jobs (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  project_id uuid not null references projects(id) on delete cascade,
  task_id uuid not null references tasks(id) on delete cascade,
  from_state text not null,
  to_state text not null,
  requested_by text not null,
  status text not null default 'pending' check (status in ('pending', 'running', 'succeeded', 'failed')),
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index work_item_transition_jobs_pending_idx
  on work_item_transition_jobs (provider, next_attempt_at, created_at)
  where status in ('pending', 'failed');

