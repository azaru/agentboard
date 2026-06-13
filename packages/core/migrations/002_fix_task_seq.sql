-- Fix next_task_seq default: was 1, should be 0 so first task gets key N-1.
ALTER TABLE boards ALTER COLUMN next_task_seq SET DEFAULT 0;
UPDATE boards SET next_task_seq = 0 WHERE next_task_seq = 1;
