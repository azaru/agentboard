-- AgentBoard project-native initial schema. Postgres only.

create table organizations (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into organizations (slug, name)
values ('default', 'Default Organization')
on conflict (slug) do nothing;

create table projects (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  name text not null,
  slug text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, name),
  unique (organization_id, slug)
);

create index projects_org_idx on projects (organization_id);

create table project_integrations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  provider text not null,
  name text not null,
  config jsonb not null default '{}'::jsonb,
  credentials_ref text,
  credentials_ciphertext text,
  credentials_iv text,
  credentials_tag text,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, provider, name)
);

alter table project_integrations
  add constraint project_integrations_id_project_unique unique (id, project_id);

create index project_integrations_project_idx on project_integrations (project_id);
create index project_integrations_provider_idx on project_integrations (provider);

create table api_keys (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  token_hash text not null unique,
  role text not null check (role in ('admin', 'worker', 'adapter')),
  organization_id uuid references organizations(id),
  project_id uuid references projects(id),
  created_at timestamptz not null default now(),
  capabilities jsonb not null default '[]'::jsonb
);

alter table api_keys
  add constraint api_keys_id_project_unique unique (id, project_id);

-- Durable persistence for the Product Reset MVP.
--
-- These tables are deliberately project-scoped and do not persist local paths,
-- model credentials, or generated repository evidence.

create table jira_work_items (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  integration_id uuid not null,
  provider text not null default 'jira' check (provider = 'jira'),
  site_url text not null,
  project_key text not null,
  external_id text not null,
  external_key text not null,
  browse_url text,
  revision text not null,
  revision_hash text not null,
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, project_id),
  unique (project_id, provider, external_id),
  unique (project_id, provider, external_key),
  foreign key (integration_id, project_id)
    references project_integrations (id, project_id)
    on delete cascade
);

create index jira_work_items_project_idx
  on jira_work_items (project_id, updated_at desc);
create index jira_work_items_integration_idx
  on jira_work_items (integration_id, project_id);

create table collaborative_edit_sessions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  jira_work_item_id uuid not null,
  stage text not null check (stage in ('business_refinement', 'technical_resolution')),
  status text not null default 'queued' check (
    status in ('queued', 'agent_working', 'needs_human', 'draft_ready', 'publishing', 'completed', 'failed')
  ),
  base_jira_revision text not null,
  base_jira_hash text not null,
  current_jira_revision text not null,
  current_jira_hash text not null,
  proposed_patch jsonb,
  proposal_id text,
  proposed_against_jira_revision text,
  proposed_against_jira_hash text,
  proposed_rationale text,
  proposed_evidence jsonb not null default '[]'::jsonb check (jsonb_typeof(proposed_evidence) = 'array'),
  proposal_created_at timestamptz,
  start_idempotency_key text not null,
  active_question_id uuid,
  publication_job_id uuid,
  publication_idempotency_key text,
  publication_expected_revision text,
  publication_expected_hash text,
  publication_requested_at timestamptz,
  last_published_job_id uuid,
  last_published_proposal_id text,
  last_published_idempotency_key text,
  last_published_expected_revision text,
  last_published_expected_hash text,
  last_published_requested_at timestamptz,
  last_publish_error text,
  created_by text not null,
  version bigint not null default 0 check (version >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, project_id),
  unique (project_id, jira_work_item_id, stage, start_idempotency_key),
  foreign key (jira_work_item_id, project_id)
    references jira_work_items (id, project_id)
    on delete cascade,
  check (proposed_patch is null or jsonb_typeof(proposed_patch) = 'object'),
  check (
    status <> 'completed'
    or (proposed_patch is null and proposal_id is null
      and proposed_against_jira_revision is null and proposed_against_jira_hash is null
      and proposed_rationale is null and proposed_evidence = '[]'::jsonb
      and proposal_created_at is null)
  ),
  check (
    (proposed_patch is null and proposal_id is null
      and proposed_against_jira_revision is null and proposed_against_jira_hash is null
      and proposed_rationale is null and proposed_evidence = '[]'::jsonb
      and proposal_created_at is null)
    or (proposed_patch is not null and proposal_id is not null
      and proposed_against_jira_revision is not null and proposed_against_jira_hash is not null
      and proposal_created_at is not null)
  ),
  check (
    (publication_job_id is null and publication_idempotency_key is null
      and publication_expected_revision is null and publication_expected_hash is null
      and publication_requested_at is null)
    or (publication_job_id is not null and publication_idempotency_key is not null
      and publication_expected_revision is not null and publication_expected_hash is not null
      and publication_requested_at is not null)
  ),
  check (
    (last_published_job_id is null and last_published_proposal_id is null
      and last_published_idempotency_key is null
      and last_published_expected_revision is null and last_published_expected_hash is null
      and last_published_requested_at is null)
    or (last_published_job_id is not null and last_published_proposal_id is not null
      and last_published_idempotency_key is not null
      and last_published_expected_revision is not null and last_published_expected_hash is not null
      and last_published_requested_at is not null)
  )
);

create index collaborative_edit_sessions_project_status_idx
  on collaborative_edit_sessions (project_id, status, updated_at desc);
create index collaborative_edit_sessions_issue_idx
  on collaborative_edit_sessions (jira_work_item_id, updated_at desc);

create table execution_sessions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  jira_work_item_id uuid not null,
  stage text not null default 'implementation' check (stage = 'implementation'),
  status text not null default 'queued' check (status in ('queued', 'running', 'verifying', 'completed', 'failed')),
  base_jira_revision text not null,
  base_jira_hash text not null,
  current_jira_revision text not null,
  current_jira_hash text not null,
  start_idempotency_key text not null,
  created_by text not null,
  version bigint not null default 0 check (version >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, project_id),
  unique (project_id, jira_work_item_id, start_idempotency_key),
  foreign key (jira_work_item_id, project_id)
    references jira_work_items (id, project_id)
    on delete cascade
);

create index execution_sessions_project_status_idx
  on execution_sessions (project_id, status, updated_at desc);
create index execution_sessions_issue_idx
  on execution_sessions (jira_work_item_id, updated_at desc);

create table conversation_turns (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  project_id uuid not null,
  sequence_no bigint not null check (sequence_no > 0),
  turn_type text not null check (turn_type in ('question', 'answer')),
  question_id uuid,
  job_id uuid,
  idempotency_key text not null,
  prompt text,
  rationale text,
  answer text,
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  author text not null,
  answered_at timestamptz,
  created_at timestamptz not null default now(),
  unique (session_id, sequence_no),
  unique (session_id, idempotency_key),
  unique (id, session_id),
  foreign key (session_id, project_id)
    references collaborative_edit_sessions (id, project_id)
    on delete cascade,
  foreign key (question_id, session_id)
    references conversation_turns (id, session_id)
    on delete cascade,
  check (
    (turn_type = 'question' and question_id is null and job_id is not null
      and prompt is not null and rationale is not null and answer is null)
    or (turn_type = 'answer' and question_id is not null and job_id is null
      and answered_at is null and prompt is null and rationale is null and answer is not null)
  )
);

alter table collaborative_edit_sessions
  add constraint collaborative_edit_sessions_active_question_fk
  foreign key (active_question_id, id) references conversation_turns(id, session_id) on delete restrict;

create unique index conversation_turns_one_open_question_idx
  on conversation_turns (session_id)
  where turn_type = 'question' and answered_at is null;
create unique index conversation_turns_one_answer_per_question_idx
  on conversation_turns (question_id)
  where turn_type = 'answer';
create index conversation_turns_session_order_idx
  on conversation_turns (session_id, sequence_no);

create table agent_jobs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  collaborative_edit_session_id uuid,
  execution_session_id uuid,
  stage text not null check (stage in ('business_refinement', 'technical_resolution', 'implementation')),
  capability text not null,
  payload jsonb not null check (
    jsonb_typeof(payload) = 'object'
    and payload ?& array['primitive', 'sessionId', 'stage']
    and payload = jsonb_build_object(
      'primitive', payload->'primitive',
      'sessionId', payload->'sessionId',
      'stage', payload->'stage'
    )
    and payload->>'primitive' in ('collaborative_edit', 'execution')
    and payload->>'sessionId' is not null
    and payload->>'stage' is not null
    and length(trim(payload->>'sessionId')) > 0
    and length(trim(payload->>'stage')) > 0
  ),
  result jsonb check (result is null or jsonb_typeof(result) = 'object'),
  status text not null default 'queued' check (status in ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 10 check (max_attempts > 0),
  idempotency_key text not null,
  available_at timestamptz not null default now(),
  lease_owner text,
  lease_expires_at timestamptz,
  fence_token uuid,
  last_error text,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (collaborative_edit_session_id, project_id)
    references collaborative_edit_sessions (id, project_id)
    on delete cascade,
  foreign key (execution_session_id, project_id)
    references execution_sessions (id, project_id)
    on delete cascade,
  check (
    (stage in ('business_refinement', 'technical_resolution')
      and collaborative_edit_session_id is not null and execution_session_id is null
      and capability = 'collaborative_edit'
      and payload->>'primitive' = 'collaborative_edit'
      and payload->>'sessionId' = collaborative_edit_session_id::text
      and payload->>'stage' = stage)
    or (stage = 'implementation'
      and collaborative_edit_session_id is null and execution_session_id is not null
      and capability = 'execution'
      and payload->>'primitive' = 'execution'
      and payload->>'sessionId' = execution_session_id::text
      and payload->>'stage' = stage)
  ),
  unique (project_id, idempotency_key),
  unique (id, project_id),
  check (
    (status = 'running' and lease_owner is not null and lease_expires_at is not null and fence_token is not null)
    or (status <> 'running' and lease_owner is null and lease_expires_at is null and fence_token is null)
  )
);

create index agent_jobs_claim_idx
  on agent_jobs (project_id, capability, available_at, created_at)
  where status in ('queued', 'failed');
create index agent_jobs_running_lease_idx
  on agent_jobs (project_id, lease_expires_at, created_at)
  where status = 'running';
create index agent_jobs_session_idx
  on agent_jobs (collaborative_edit_session_id, created_at);
create index agent_jobs_execution_session_idx
  on agent_jobs (execution_session_id, created_at);

alter table conversation_turns
  add constraint conversation_turns_job_fk
  foreign key (job_id, project_id) references agent_jobs(id, project_id) on delete restrict;

create table runner_registrations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  api_key_id uuid,
  runner_key text not null,
  name text not null,
  runner_version text not null default 'unknown',
  protocol_version text not null default 'product-reset/1',
  capabilities jsonb not null check (
    jsonb_typeof(capabilities) = 'array' and jsonb_array_length(capabilities) > 0
  ),
  status text not null default 'active' check (status in ('active', 'offline', 'revoked')),
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, runner_key),
  unique (api_key_id),
  unique (id, project_id),
  foreign key (api_key_id, project_id)
    references api_keys (id, project_id)
    on delete restrict
);

create index runner_registrations_project_status_idx
  on runner_registrations (project_id, status, updated_at desc);
create index runner_registrations_capabilities_idx
  on runner_registrations using gin (capabilities jsonb_path_ops)
  where status = 'active';

create table runner_pairings (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  code_hash text not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  consumed_by_runner_id uuid,
  created_by text not null,
  name text not null,
  created_at timestamptz not null default now(),
  unique (id, project_id),
  unique (code_hash),
  foreign key (consumed_by_runner_id, project_id)
    references runner_registrations (id, project_id)
    on delete restrict,
  check ((consumed_at is null) = (consumed_by_runner_id is null)),
  check (expires_at > created_at),
  check (code_hash ~ '^[0-9a-f]{64}$')
);

create index runner_pairings_active_idx
  on runner_pairings (project_id, expires_at)
  where consumed_at is null;

create table project_repositories (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  integration_id uuid not null,
  provider text not null default 'github' check (provider = 'github'),
  external_id text not null,
  owner text not null,
  name text not null,
  full_name text not null,
  web_url text,
  mapping_key text not null,
  default_branch text,
  enabled boolean not null default true,
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, provider, external_id),
  unique (project_id, provider, full_name),
  unique (project_id, mapping_key),
  check (full_name = owner || '/' || name),
  check (mapping_key ~ '^[A-Za-z0-9][A-Za-z0-9._-]*$'),
  foreign key (integration_id, project_id)
    references project_integrations (id, project_id)
    on delete cascade
);

create index project_repositories_project_enabled_idx
  on project_repositories (project_id, enabled, mapping_key);
create index project_repositories_integration_idx
  on project_repositories (integration_id, project_id);

create table outbox_jobs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  integration_id uuid,
  collaborative_edit_session_id uuid,
  execution_session_id uuid,
  kind text not null,
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  result jsonb check (result is null or jsonb_typeof(result) = 'object'),
  result_jira_revision text,
  result_jira_hash text,
  idempotency_key text not null,
  jira_base_revision text,
  jira_base_hash text,
  status text not null default 'pending' check (status in ('pending', 'running', 'succeeded', 'failed', 'dead_letter')),
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 10 check (max_attempts > 0),
  available_at timestamptz not null default now(),
  lease_owner text,
  lease_expires_at timestamptz,
  fence_token uuid,
  last_error text,
  dead_lettered_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, kind, idempotency_key),
  foreign key (integration_id, project_id)
    references project_integrations (id, project_id)
    on delete restrict,
  foreign key (collaborative_edit_session_id, project_id)
    references collaborative_edit_sessions (id, project_id)
    on delete cascade,
  foreign key (execution_session_id, project_id)
    references execution_sessions (id, project_id)
    on delete cascade,
  check (
    kind <> 'jira_issue_update'
    or (integration_id is not null and jira_base_revision is not null and jira_base_hash is not null
      and collaborative_edit_session_id is not null)
  ),
  check (
    kind <> 'jira_workspace_link'
    or (integration_id is not null and collaborative_edit_session_id is not null
      and execution_session_id is null
      and payload ?& array['jiraIssue', 'workspaceUrl']
      and jsonb_typeof(payload->'jiraIssue') = 'object'
      and (payload->'jiraIssue') ?& array['provider', 'siteUrl', 'projectKey', 'issueKey', 'issueId']
      and payload->>'workspaceUrl' <> '')
  ),
  check (not (collaborative_edit_session_id is not null and execution_session_id is not null)),
  check (
    (status = 'running' and lease_owner is not null and lease_expires_at is not null and fence_token is not null)
    or (status <> 'running' and lease_owner is null and lease_expires_at is null and fence_token is null)
  ),
  check (status <> 'dead_letter' or dead_lettered_at is not null),
  check ((result_jira_revision is null) = (result_jira_hash is null)),
  check (status <> 'succeeded' or kind <> 'jira_issue_update'
    or (result_jira_revision is not null and result_jira_hash is not null))
);

create index outbox_jobs_claim_idx
  on outbox_jobs (project_id, kind, available_at, created_at)
  where status in ('pending', 'failed');
create index outbox_jobs_running_lease_idx
  on outbox_jobs (project_id, lease_expires_at, created_at)
  where status = 'running';
create index outbox_jobs_dead_letter_idx
  on outbox_jobs (project_id, created_at desc)
  where status = 'dead_letter';
