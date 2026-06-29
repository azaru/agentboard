-- Clarify should move to the development queue when technical clarification
-- succeeds, and claiming that queue should start implementation.

update project_workflow
set config =
  jsonb_set(
    (config #- '{states,clarify-technical,exit,requires}'),
    '{states,ready-to-develop,onEnter,claimTo}',
    '"in-progress"'::jsonb,
    true
  ),
  updated_at = now()
where config->'states' ? 'clarify-technical'
  and config->'states' ? 'ready-to-develop';

update agent_profiles
set prompt_template = 'Clarify the user/business intent behind the work item, not AgentBoard runner mechanics. Review task, conversation, previous runs, context docs, and relevant repo evidence before asking. If blocked after inference, ask one concise business question and wait. If clear, attach refined-spec.md with intent, scope, acceptance criteria, non-goals, assumptions, and evidence, then succeed.',
    updated_at = now()
where key = 'business-clarifier';

update agent_profiles
set prompt_template = 'Clarify the technical implementation path from refined-spec.md, task context, prior conversation, previous runs, docs, and repo evidence. If blocked after inference, ask one concise technical question and wait. If clear, attach tech-spec.md, acceptance.json using schemaVersion 2 with verifiable id/description/check criteria plus repo/cwd/scope when known, and technical-scope.json using schemaVersion 1 with affectedRepos, components, owners, reviewers, risks, noGoZones, verificationPlan entries referencing acceptance ids, and implementationNotes; then succeed.',
    updated_at = now()
where key = 'technical-clarifier';
