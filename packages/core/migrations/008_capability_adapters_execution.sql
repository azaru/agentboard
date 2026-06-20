-- Capability adapters and execution adapter selection for agent profiles.

alter table agent_profiles
  add column executor_key text not null default 'polling-worker',
  add column executor_config jsonb not null default '{}'::jsonb;

update runs
set agent_profile_snapshot =
  agent_profile_snapshot ||
  jsonb_build_object(
    'executorKey',
    coalesce(agent_profiles.executor_key, 'polling-worker'),
    'executorConfig',
    coalesce(agent_profiles.executor_config, '{}'::jsonb)
  )
from agent_profiles
where runs.agent_profile_id = agent_profiles.id
  and not (agent_profile_snapshot ? 'executorKey');

update runs
set agent_profile_snapshot =
  agent_profile_snapshot ||
  jsonb_build_object(
    'executorKey',
    'polling-worker',
    'executorConfig',
    '{}'::jsonb
  )
where not (agent_profile_snapshot ? 'executorKey');
