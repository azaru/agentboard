-- Project-native workflow storage.
-- Project becomes the canonical owner of workflow config and task-key allocation,
-- previously held by the boards table. tasks/events gain a direct project_id.
-- boards and board_id columns remain for now; migration 013 drops them once code
-- no longer reads them.

create table project_workflow (
  project_id uuid primary key references projects(id) on delete cascade,
  config jsonb not null default '{}'::jsonb,
  config_yaml text not null default '',
  next_task_seq int not null default 0,
  updated_at timestamptz not null default now()
);

insert into project_workflow (project_id, config, config_yaml, next_task_seq)
select p.id, b.config, b.config_yaml, b.next_task_seq
from projects p
join boards b on b.id = p.board_id;

alter table tasks add column project_id uuid references projects(id);
update tasks t
set project_id = p.id
from projects p
where p.board_id = t.board_id;
alter table tasks alter column project_id set not null;
create index tasks_project_state_idx on tasks (project_id, state);
create index tasks_active_project_state_idx on tasks (project_id, state) where external_deleted_at is null;

-- External work-item ids are now scoped to the project, not the board.
drop index if exists tasks_board_external_provider_external_id_idx;
create unique index tasks_project_external_provider_external_id_idx
  on tasks (project_id, external_provider, external_id)
  where external_provider is not null and external_id is not null;

-- board_id columns become vestigial: project is now canonical. Drop NOT NULL so
-- project-native writes succeed; migration 013 removes the columns entirely.
alter table tasks alter column board_id drop not null;
alter table projects alter column board_id drop not null;

alter table events add column project_id uuid;
update events e
set project_id = p.id
from projects p
where p.board_id = e.board_id;
create index events_project_idx on events (project_id);
