-- Retryable outbox for opening external pull requests after an agent run pushes a
-- branch. The runner commits+pushes the worktree branch; opening the PR is an
-- external effect (decisions #14/#16) so it is enqueued and processed by jobs.

create table pr_open_jobs (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  integration_id uuid not null references project_integrations(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  task_id uuid not null references tasks(id) on delete cascade,
  run_id uuid references runs(id) on delete set null,
  repository text not null,
  head_branch text not null,
  head_sha text not null,
  base_branch text not null,
  title text not null,
  body text not null default '',
  status text not null default 'pending' check (status in ('pending', 'running', 'succeeded', 'failed')),
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error text,
  external_pr_number int,
  external_pr_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index pr_open_jobs_pending_idx
  on pr_open_jobs (integration_id, next_attempt_at, created_at)
  where status in ('pending', 'failed');

-- One PR-open job per branch per integration, ever: re-running finishRun for the
-- same pushed branch must not enqueue a second job (the adapter openPr is also
-- idempotent against GitHub).
create unique index pr_open_jobs_integration_branch_idx
  on pr_open_jobs (integration_id, head_branch);
