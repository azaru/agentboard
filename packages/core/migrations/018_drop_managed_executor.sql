-- migration 018: drop managed executor type
-- The managed executor was never implemented. This migration sanitises
-- any rows that somehow got the value and tightens the CHECK constraint
-- so only remote_worker is valid going forward (decision #31).

update agent_profiles
   set executor_type = 'remote_worker'
 where executor_type = 'managed';

alter table agent_profiles
  drop constraint if exists agent_profiles_executor_type_check;

alter table agent_profiles
  add constraint agent_profiles_executor_type_check
  check (executor_type in ('remote_worker'));
