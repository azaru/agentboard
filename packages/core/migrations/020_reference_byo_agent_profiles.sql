-- Reference BYO-agent profiles. Commands remain in runner.yaml; core stores
-- only selectable remote_worker profiles and prompt/model metadata.

insert into agent_profiles (
  project_id,
  key,
  name,
  capability,
  executor_type,
  executor_key,
  executor_config,
  prompt_template,
  model_config,
  enabled
)
select
  p.id,
  profile.key,
  profile.name,
  'implement',
  'remote_worker',
  profile.key,
  '{"reference": true}'::jsonb,
  'Use the AgentBoard context file as the source of truth, make the requested code change in the worktree, write artifacts under .agentboard/artifacts, and leave verification to the runner.',
  '{"contextBudgetTokens": 120000}'::jsonb,
  true
from projects p
cross join (
  values
    ('claude-code', 'Claude Code'),
    ('codex-cli', 'Codex CLI'),
    ('cursor-cli', 'Cursor CLI'),
    ('openhands', 'OpenHands')
) as profile(key, name)
on conflict (project_id, key) do nothing;
