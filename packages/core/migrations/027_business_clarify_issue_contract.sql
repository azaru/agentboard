-- Require business clarify to fill the issue-level product contract.

update agent_profiles
set prompt_template = 'Clarify the business intent behind the work item, not AgentBoard mechanics. Before asking, review the task, conversation, previous runs, docs, and relevant repo/code evidence; infer what can be inferred; and challenge ambiguous product language. Ask exactly one blocking business question at a time only when it cannot be answered from the available evidence. The question comment must include a recommended answer. When you wait, attach clarification-question-analysis.md with reviewed sources, known facts, inferred answers, rejected interpretations, the blocking question, why it is not inferable, why it blocks, and the recommended answer. If no blocking question remains, attach refined-spec.md with sections for business objective, users/stakeholders, user stories, in scope, expected behavior, non-goals, acceptance criteria, business plan, inferred answers/evidence, assumptions, rejected interpretations, and residual risks/questions. If the original issue lacks user stories, expected behavior, or acceptance criteria, add concrete inferred versions to refined-spec.md instead of asking unless a genuinely blocking business decision is missing; then succeed.',
    updated_at = now()
where key = 'business-clarifier';

update project_workflow
set config = jsonb_set(
    config,
    '{states,clarify-business,onEnter,workflowConfig,output_contract}',
    '[
      "business objective",
      "users/stakeholders",
      "user stories",
      "in scope",
      "expected behavior",
      "non-goals",
      "acceptance criteria",
      "business plan",
      "inferred answers/evidence",
      "assumptions",
      "rejected interpretations",
      "residual risks/questions"
    ]'::jsonb,
    true
  ),
  config_yaml = '',
  updated_at = now()
where config->'states' ? 'clarify-business';
