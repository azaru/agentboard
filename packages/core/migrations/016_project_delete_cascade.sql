-- Allow deleting a project to cascade through its tasks and their children.
-- Project is the canonical owner (decisions #1, #21): tasks/runs/comments/context
-- and project-scoped events must disappear with the project.

-- tasks.project_id lost its cascade when introduced in 012; restore it.
alter table tasks drop constraint if exists tasks_project_id_fkey;
alter table tasks add constraint tasks_project_id_fkey
  foreign key (project_id) references projects(id) on delete cascade;

-- task children from 001_init were created without cascade.
alter table runs drop constraint if exists runs_task_id_fkey;
alter table runs add constraint runs_task_id_fkey
  foreign key (task_id) references tasks(id) on delete cascade;

alter table context_docs drop constraint if exists context_docs_task_id_fkey;
alter table context_docs add constraint context_docs_task_id_fkey
  foreign key (task_id) references tasks(id) on delete cascade;

alter table comments drop constraint if exists comments_task_id_fkey;
alter table comments add constraint comments_task_id_fkey
  foreign key (task_id) references tasks(id) on delete cascade;

-- events.project_id was added in 012 as a plain column with no FK; give it one
-- so project-scoped events are cleaned up too. Null out any orphans first.
update events set project_id = null
  where project_id is not null
    and project_id not in (select id from projects);
alter table events drop constraint if exists events_project_id_fkey;
alter table events add constraint events_project_id_fkey
  foreign key (project_id) references projects(id) on delete cascade;
