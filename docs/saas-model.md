# SaaS Product Model

AgentBoard is a SaaS orchestration product. It is not a Jira/GitHub/Linear replacement. Customers connect AgentBoard to their existing work systems, then AgentBoard coordinates agents, runs, queues, context, and workflow automation around that external source of work.

Customers must not manage project YAML files.

## Product Objects

- **Organization**: billing/security boundary.
- **Project**: customer-facing workspace that connects one or more external work systems to AgentBoard orchestration.
- **Workflow template**: product-owned preset such as software team, support queue, or bug triage.
- **Workflow config**: project-specific state machine stored in the database as structured config.
- **Integration**: a configured connection to Jira, GitHub, Linear, etc., including credentials, project/repository selection, webhook config, and status/state mapping.

The current implementation has real `organizations`, `projects`, and `project_integrations` tables. Execution still bridges through `projects.board_id -> boards.id` while runners, queues, and legacy adapters are migrated.

## Configuration Source Of Truth

The database is the source of truth for AgentBoard orchestration state: projects, integration config, workflow config, tasks as canonical mirrored records, runs, events, leases, context, and comments.

External systems may remain the customer's day-to-day work source. AgentBoard should not assume it owns the customer's entire task-management UX.

YAML is only acceptable as:

- a development fixture,
- a built-in template authoring format,
- an admin import/export mechanism,
- a migration/debugging tool.

YAML is not the customer runtime model, and the SaaS must not create one YAML file per customer or per project.

## Creation Flow

The SaaS project creation path should be:

1. User clicks **New Project** in the UI.
2. User chooses a name and optional workflow template.
3. User connects an integration such as Jira/GitHub/Linear or chooses a manual/dev source.
4. User maps external statuses/labels/events to AgentBoard logical states.
5. Server creates the project row and stores structured workflow/integration config in Postgres.
6. UI selects the new project immediately.

No local file is involved.

## Implementation Direction

- Built-in template catalog endpoint exists: `GET /v1/project-templates`.
- Project creation endpoint exists: `POST /v1/projects`.
- Project integration endpoints exist: `GET/POST /v1/projects/:id/integrations` and `PATCH /v1/projects/:id/integrations/:integrationId`.
- Keep `/v1/boards/apply` as an admin/dev import path, not the primary product path.
- Continue migrating internal execution routes from board terminology to project terminology.
- Add a **New Project** flow in the UI that includes integration setup/mapping.
- Implement adapters against `project_integrations`, starting with Jira and GitHub PRs.
