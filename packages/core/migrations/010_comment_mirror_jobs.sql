-- Retryable outbox for mirroring AgentBoard comments to external work item providers.

create table comment_mirror_jobs (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  task_id uuid not null references tasks(id) on delete cascade,
  comment_id uuid references comments(id) on delete set null,
  author text not null,
  body text not null,
  status text not null default 'pending' check (status in ('pending', 'running', 'succeeded', 'failed')),
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index comment_mirror_jobs_pending_idx
  on comment_mirror_jobs (provider, next_attempt_at, created_at)
  where status in ('pending', 'failed');

create unique index comment_mirror_jobs_provider_comment_idx
  on comment_mirror_jobs (provider, comment_id)
  where comment_id is not null;
