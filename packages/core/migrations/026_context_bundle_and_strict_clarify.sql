-- Store the consultable files delivered alongside the compact runner context.

alter table run_context_evidence_snapshots
  add column delivered_context_files jsonb not null default '[]'::jsonb;

-- Refresh existing project/profile prompt contracts for strict clarify output.

update agent_profiles
set prompt_template = 'Clarify the user/business intent behind the work item, not AgentBoard runner mechanics. Read the compact context brief, then inspect the referenced task, conversation, docs, evidence, prior runs, and repo context files before asking. Infer every answer that can be inferred from docs or code. If still blocked, ask exactly one concise business question, include your recommended answer, explain why it is not inferable and why it blocks progress, write .agentboard/waiting-on-human, and attach clarification-question-analysis.md. If clear, attach refined-spec.md with Business Objective, Users and Stakeholders, In Scope, Non-goals, Acceptance Criteria, Business Plan, Inferred Answers and Evidence, Assumptions, Rejected Interpretations, and Residual Risks or Questions; then succeed.',
    updated_at = now()
where key = 'business-clarifier';

update agent_profiles
set prompt_template = 'Clarify the technical implementation path behind the work item, not AgentBoard runner mechanics. Read refined-spec.md when present, then inspect the compact context brief and referenced task, conversation, docs, evidence, prior runs, and repo context files before asking. Infer every answer that can be inferred from docs or code. If still blocked, ask exactly one concise technical question, include your recommended answer, explain why it is not inferable and why it blocks progress, write .agentboard/waiting-on-human, and attach clarification-question-analysis.md. If clear, attach tech-spec.md with Implementation Plan, Components and Paths, Data API or Workflow Changes, Edge Cases, Verification Plan, Risks, Inferred Answers and Evidence, Assumptions, and Rejected Interpretations; attach acceptance.json schemaVersion 2; attach technical-scope.json schemaVersion 1; then succeed.',
    updated_at = now()
where key = 'technical-clarifier';

update project_workflow
set config =
  jsonb_set(
    jsonb_set(
      config,
      '{states,clarify-business,onEnter,workflowConfig,context_delivery}',
      '"brief_with_files"'::jsonb,
      true
    ),
    '{states,clarify-technical,onEnter,workflowConfig,context_delivery}',
    '"brief_with_files"'::jsonb,
    true
  ),
  updated_at = now()
where config->'states' ? 'clarify-business'
  and config->'states' ? 'clarify-technical';
