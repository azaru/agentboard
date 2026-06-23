-- Retire boards entirely. Project (via project_workflow) is the sole owner of
-- workflow config and task-key allocation; tasks/events reference project_id.
-- Dropping the board_id columns also drops their indexes and FKs to boards.

drop index if exists tasks_active_board_state_idx;
drop index if exists tasks_board_state_idx;

alter table tasks drop column board_id;
alter table events drop column board_id;
alter table projects drop column board_id;

drop table boards;
