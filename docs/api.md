# REST API

Base path `/v1`. JSON in/out. Server: Fastify, default port `4000` (`PORT` env).

## SaaS Direction And Transitional State

AgentBoard's product model is **organizations → projects → integrations → tasks/runs/events**. External systems such as Jira/GitHub/Linear can remain the customer's day-to-day source of work; AgentBoard stores canonical mirrored task records for orchestration. The current implementation has project-first APIs backed by `projects`, while execution still bridges through the legacy `boards` table. Treat `/v1/boards/*` as transitional compatibility/admin import, not the final SaaS customer API.

Project APIs:

- `GET /v1/project-templates` — list product-owned workflow templates.
- `POST /v1/projects` — create a customer project from a built-in template. Body `{ name, slug?, templateKey? }`. Returns `{ project, integrations }`. Admin only. The API still accepts optional `integrations[]` for import/bootstrap, but the product flow should create integrations as a separate step.
- `GET /v1/projects` / `GET /v1/projects/:id` — list/read projects scoped to the authenticated organization.
- `POST /v1/projects/:id/integrations` — connect Jira/GitHub/Linear/etc. and store credentials/mapping metadata. Body `{ provider, name?, config?, credentials?, credentialsRef?, enabled?, discover? }`. `credentials` is write-only and stored encrypted; responses expose only `hasCredentials`. With `discover: true`, the server uses the supplied credentials to read the external project/repository before storing the integration and enriches `config` with discovered metadata.
- `PATCH /v1/projects/:id/integrations/:integrationId` — update external status/label/event mapping and optionally replace credentials.
- `GET /v1/projects/:id/integrations` — list configured integrations.

Workflow update through `PATCH /v1/projects/:id/workflow` is still pending; use `/v1/boards/apply` only as an admin/dev import path while that route lands.

## Auth

`Authorization: Bearer <token>`. Token hashed (sha256) and matched against `api_keys`. Roles:

| Role | Allowed |
|---|---|
| `admin` | everything |
| `worker` | read, claim/release/move/done, comments, context, runs |
| `adapter` | create tasks, webhooks, comments, context, read |

Bootstrap: if the `api_keys` table is empty, the env var `AGENTBOARD_DEV_TOKEN` (if set) is accepted as an admin token. `pnpm create-key -- --name dev --role admin` inserts a key and prints the raw token once.

Errors: `{ "error": { "code": "<machine_code>", "message": "..." } }`. Codes: `unauthorized` (401), `forbidden` (403), `not_found` (404), `conflict` (409, claim lost / lease held by other / dedup hit), `invalid_transition` (422), `validation_failed` (422), `bad_request` (400).

## Endpoints

### Projects / boards / config
- `GET /v1/project-templates` — product-owned workflow template catalog.
- `POST /v1/projects` — create a project from a template and optional initial integrations.
- `GET /v1/projects` / `GET /v1/projects/:id` — project-first list/read. Response includes `boardName` while execution routes still use board compatibility.
- `GET /v1/projects/:id/integrations` — list project integrations.
- `POST /v1/projects/:id/integrations` — create project integration. Initial supported provider keys are `jira` and `github_prs`; the schema intentionally stores provider config as JSON because each adapter has different mapping needs. Body may include write-only `credentials`.
- `PATCH /v1/projects/:id/integrations/:integrationId` — update `name`, `config`, `credentials`, `credentialsRef`, and/or `enabled`. Omit `credentials` to keep existing credentials; send `credentials: null` to clear them.
- `POST /v1/boards/apply` — **admin/dev import path**. Body `{ "yaml": "<dsl source>" }`. Validates (see dsl.md), upserts the current project-like `boards` row by `name`. Returns `{ board, warnings }`. Admin only.
- `POST /v1/boards/validate` — **admin/dev validation path**. Same body, never writes. Returns `{ valid, errors, warnings }`.
- `GET /v1/boards` / `GET /v1/boards/:name` — current compatibility API for board-backed execution.

### Tasks
- `POST /v1/tasks` — current compatibility shape `{ board, title, description?, state?, external_provider?, external_id? }`. State defaults to project/board `initial_state`; explicit and default states must be declared in config. Final SaaS task ingestion primarily comes from configured integrations/webhooks. Direct task creation should be retained for dev/manual/import use and should use project identity, e.g. `{ projectId, title, ... }` or nested `POST /v1/projects/:id/tasks`. Returns task. Emits `task.created`, then runs trigger policy on the initial state (entering the initial state counts as entering a state).
- `GET /v1/tasks?board=&state=&claimed=` — list active tasks. Tasks soft-deleted because their external Jira issue was deleted are hidden by default.
- `GET /v1/tasks/:key` — task detail incl. latest context doc versions and last 5 runs.
- `GET /v1/tasks/:key/context` — `{ docs: [{ name, version, content }] }` (latest version per name).
- `POST /v1/tasks/:key/move` — `{ to, actor? }`. Validates transition against board state machine (allowed = `exit.to` plus `transitions[]` of current state; if a state declares neither, any move is allowed). Emits `task.state_changed`, runs trigger policy (may create a pending run, dedup-keyed by this event). 422 `invalid_transition` otherwise.
- `POST /v1/tasks/:key/claim` — `{ worker, ttl_seconds? }`. Claims this specific task if free or lease-expired or already held by the same worker (renewal). 409 if held by another.
- `POST /v1/tasks/:key/release` — `{ worker }`. Clears lease. Emits `task.released`.
- `POST /v1/tasks/:key/done` — `{ worker?, output? }`. Moves to the board's `done_state` (config) honoring transition rules, releases lease.
- `POST /v1/tasks/:key/comments` — `{ author, body, external_id? }`. Emits `comment.added`. Triggers waiting-on-human resume policy. If the task is Jira/GitHub-PR-linked and the author is not the adapter, the server mirrors the comment to the external system best-effort.
- `GET /v1/tasks/:key/comments`
- `POST /v1/tasks/:key/context` — `{ name, content, created_by }`. New version. Concurrent same-name attaches retry on version conflicts and emit `context.attached` only after a version insert succeeds.

### Queues
- `POST /v1/queues/:state/next` — `{ board, worker, ttl_seconds? }`. Atomic claim-next (SKIP LOCKED, see data-model.md). 200 with task, or 204 when queue empty. Emits `task.claimed`.

### Runs
- `GET /v1/runs?status=&workflow=&task=` — list, newest first.
- `GET /v1/runs/:id`
- `POST /v1/runs/:id/start` — `{ worker }`. Atomic `pending → running` (update ... where status='pending'); 409 if already taken. Emits `run.started`.
- `POST /v1/runs/:id/finish` — `{ worker, status: "succeeded"|"failed"|"waiting_on_human", output?, error? }`. Only the worker recorded by `start` may finish a `running` run; pending, terminal, and mismatched-worker finishes return 409. Emits `run.finished` or `run.waiting_on_human`. `waiting_on_human` releases the task lease only if the same worker still owns it.
- `POST /v1/tasks/:key/runs` — `{ workflow, workflow_config? }`. Manual run (CLI `agentboard run`). Dedup key uses the creating event id, so manual runs are never deduped against trigger runs.

### Events
- `GET /v1/events?since=<id>&task=<key>&type=` — JSON list (max 500).
- `GET /v1/events/stream?since=&task=&type=` — **SSE**. Each event: `id: <event_id>\ndata: <json>\n\n`. Heartbeat comment every 25s. Backfills from `since` then live-tails (poll Postgres every 1s — no LISTEN/NOTIFY in MVP).

### Misc
- `GET /health` — no auth, `{ ok: true }`.
- `GET /ui/*` — static control-plane UI for project setup, integrations, runs, queues, events, and workflow inspection.
- `POST /v1/webhooks/jira?secret=<WEBHOOK_SECRET>` — see adapter-jira.md. Secret query param instead of bearer auth (Jira can't set headers). The secret is resolved from that project's Jira integration credentials.
- `POST /v1/projects/:id/integrations/:integrationId/sync` — admin-only Jira backfill/reconcile. Creates missing mirrored tasks, aligns mapped statuses, restores previously soft-deleted tasks that reappear, and soft-deletes local tasks whose Jira issue is no longer returned by Jira search.
- `POST /v1/webhooks/github/prs` — GitHub PR webhook endpoint. Validates `X-Hub-Signature-256` with the matched repository integration's `webhookSecret`.

## Trigger policy (core, runs on every state entry)

1. Entered state has `on_enter.run_workflow` → insert run `pending` with dedup key `task_id:state_changed_event_id:workflow`. Unique-violation = duplicate delivery → silently skip.
2. Entered state has `on_enter.mode: queue` → nothing to do; tasks in that state are claimable.
3. `comment.added` on a task whose latest run is `waiting_on_human` → insert new run, same workflow, dedup key `task_id:comment_event_id:workflow`, `workflow_config.resume_from` = previous run id.
