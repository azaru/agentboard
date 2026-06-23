-- SaaS project model.
-- Boards remain as an internal execution/workflow storage table while project owns the public model.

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
  board_id uuid not null unique references boards(id) on delete cascade,
  name text not null,
  slug text not null,
  template_key text,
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

create index project_integrations_project_idx on project_integrations (project_id);
create index project_integrations_provider_idx on project_integrations (provider);

alter table api_keys
  add column organization_id uuid references organizations(id),
  add column project_id uuid references projects(id);

with default_org as (
  select id from organizations where slug = 'default'
)
insert into projects (organization_id, board_id, name, slug)
select default_org.id, boards.id, boards.name, boards.name
from boards
cross join default_org
on conflict (board_id) do nothing;

update api_keys
set organization_id = (select id from organizations where slug = 'default')
where organization_id is null;
