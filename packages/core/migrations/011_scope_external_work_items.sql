-- External work item ids are scoped to the AgentBoard project/board.
-- During the board-to-project migration, tasks still store board_id directly.

alter table tasks
  drop constraint if exists tasks_external_provider_external_id_key;

create unique index if not exists tasks_board_external_provider_external_id_idx
  on tasks (board_id, external_provider, external_id)
  where external_provider is not null and external_id is not null;
