-- Task keys are unique within a project, not globally. Existing keys are left
-- unchanged; new keys use project_workflow.next_task_seq directly.

create unique index if not exists tasks_project_key_idx
  on tasks (project_id, key);

alter table tasks drop constraint if exists tasks_key_key;
drop index if exists tasks_key_key;
