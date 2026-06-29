-- API-first workers and project-scoped agent profiles.

create table agent_profiles (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  key text not null,
  name text not null,
  capability text not null,
  executor_type text not null check (executor_type in ('remote_worker', 'managed')),
  prompt_template text not null default '',
  model_config jsonb not null default '{}'::jsonb,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, key)
);

create index agent_profiles_project_idx on agent_profiles (project_id);
create index agent_profiles_capability_idx on agent_profiles (project_id, capability) where enabled;

alter table runs
  add column agent_profile_id uuid references agent_profiles(id),
  add column agent_profile_snapshot jsonb not null default '{}'::jsonb;

create index runs_agent_profile_idx on runs (agent_profile_id);

alter table api_keys
  add column capabilities jsonb not null default '[]'::jsonb;

insert into agent_profiles (project_id, key, name, capability, executor_type, prompt_template, model_config)
select
  p.id,
  profile.key,
  profile.name,
  profile.capability,
  profile.executor_type,
  profile.prompt_template,
  '{}'::jsonb
from projects p
cross join (
  values
    (
      'clarify',
      'Clarify Agent',
      'clarify',
      'remote_worker',
      'Read the full work item, prior conversation, previous runs, and context docs. Ask blocking questions with waiting_on_human or attach the requested clarification artifact and succeed.'
    ),
    (
      'business-clarifier',
      'Business Clarifier',
      'clarify',
      'remote_worker',
      'Clarify the user/business intent behind the work item, not AgentBoard runner mechanics. Review task, conversation, previous runs, context docs, and relevant repo evidence before asking. If blocked after inference, ask one concise business question and wait. If clear, attach refined-spec.md with intent, scope, acceptance criteria, non-goals, assumptions, and evidence, then succeed.'
    ),
    (
      'technical-clarifier',
      'Technical Clarifier',
      'clarify',
      'remote_worker',
      'Clarify the technical implementation path from refined-spec.md, task context, prior conversation, previous runs, docs, and repo evidence. If blocked after inference, ask one concise technical question and wait. If clear, attach tech-spec.md, acceptance.json using schemaVersion 2 with verifiable id/description/check criteria plus repo/cwd/scope when known, and technical-scope.json using schemaVersion 1 with affectedRepos, components, owners, reviewers, risks, noGoZones, verificationPlan entries referencing acceptance ids, and implementationNotes; then succeed.'
    )
) as profile(key, name, capability, executor_type, prompt_template)
on conflict (project_id, key) do nothing;
