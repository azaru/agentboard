-- Persist the exact context rendered by the runner and delivered to the agent.

alter table run_context_evidence_snapshots
  add column rendered_context text,
  add column rendered_context_hash text,
  add column rendered_context_bytes integer,
  add column rendered_context_tokens_estimate integer,
  add column rendered_context_recorded_at timestamptz;
