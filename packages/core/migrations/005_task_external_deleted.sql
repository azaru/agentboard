alter table tasks
  add column if not exists external_deleted_at timestamptz;

create index if not exists tasks_active_board_state_idx
  on tasks (board_id, state)
  where external_deleted_at is null;
