# Control-plane UI

AgentBoard is a SaaS orchestration product. The UI is the customer-facing surface for creating/selecting projects, connecting integrations, mapping workflows, and observing/operating agent runs. It is not merely an internal admin console, but it is also not a replacement for Jira/GitHub/Linear as the customer's daily task-management UI.

Current MVP implementation: static vanilla HTML/JS served by the server at `/ui` (`packages/server/public/`). No build step, no framework. Token pasted once, kept in `localStorage`, sent as Bearer header from `fetch`. It lists/selects projects via `/v1/projects` and includes a minimal **New Project** + **Integrations** flow for local dogfood.

Product direction:

- Project selector is first-class.
- Users can create a project from built-in workflow templates.
- Users can connect an external work system such as Jira/GitHub/Linear and map external statuses/events to AgentBoard logical states.
- Database is the AgentBoard orchestration source of truth for project workflow config, integration mapping, mirrored tasks, runs, leases, events, and context.
- YAML import/export is admin/dev tooling, not normal customer onboarding.
- External work systems remain valid customer-facing sources of work; AgentBoard keeps canonical mirrored task records for orchestration, runs, leases, events, context, and automation.

Views (tabs in one page):
1. **Project selector / New Project** — choose an existing project or create one from a template and integration setup flow.
2. **Integrations** — configure Jira/GitHub/Linear connection, external project/repository, webhook status, and status/label/event mapping.
3. **Runs** — table: run id (short), task key, workflow, status (color chip), worker, started/finished, error. Click → output JSON + error detail. Auto-refresh 5s.
4. **Queues / Tasks** — operational view of mirrored tasks and leases by logical state. MVP can remain read-mostly; actions should be limited to orchestration operations that do not desync the external work system.
5. **Events** — live tail via `GET /v1/events/stream` (EventSource won't carry headers — pass `?token=` query param, server accepts it for the stream endpoint only) plus initial backfill.
6. **Workflow** — state machine as a simple list (state → transitions, triggers, queue mode), plus template metadata. YAML display/import may exist behind admin/dev controls, not as the primary project config UX.

Dark, dense, work-focused styling; no CSS framework in the MVP.
