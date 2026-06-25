alter table agent_profiles
  add column if not exists capabilities jsonb not null default '[]'::jsonb;

update agent_profiles
   set capabilities = jsonb_build_array(capability)
 where capabilities = '[]'::jsonb
   and capability in ('clarify', 'implement', 'bugfix', 'feature', 'refactor', 'test', 'documentation', 'review');

update agent_profiles
   set capabilities = '["implement", "feature", "bugfix", "refactor", "test"]'::jsonb
 where key in ('claude-code', 'codex-cli');

update agent_profiles
   set capabilities = '["implement", "feature", "refactor"]'::jsonb
 where key = 'cursor-cli';

update agent_profiles
   set capabilities = '["implement", "feature", "bugfix", "test"]'::jsonb
 where key = 'openhands';
