alter table tasks
  add column if not exists metadata jsonb not null default '{}'::jsonb;
