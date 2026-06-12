# REST API

Base path `/v1`. JSON in/out. Server: Fastify, default port `4000` (`PORT` env).

## Auth

`Authorization: Bearer <token>`. Token hashed (sha256) and matched against `api_keys`. Roles:

| Role | Allowed |
|---|---|
| `admin` | everything |
| `worker` | read, claim/release/move/done, comments, context, runs |
| `adapter` | create tasks, webhooks, comments, context, read |

Bootstrap: if the `api_keys` table is empty, the env var `AGENTBOARD_DEV_TOKEN` (if set) is accepted as an admin token. `npm run create-key -- --name dev --role admin` inserts a key and prints the raw token once.

Errors: `{ "error": { "code": "<machine_code>", "message": "..." } }`. Codes: `unauthorized` (401), `forbidden` (403), `not_found` (404), `conflict` (409, claim lost / lease held by other / dedup hit), `invalid_transition` (422), `validation_failed` (422), `bad_request` (400).

## Endpoints

### Boards / config
- `POST /v1/boards/apply` — body `{ "yaml": "<dsl source>" }`. Validates (see dsl.md), upserts board by `name`. Returns `{ board, warnings }`. Admin only.
- `POST /v1/boards/validate` — same body, never writes. Returns `{ valid, errors, warnings }`.
- `GET /v1/boards` / `GET /v1/boards/:name` — board with config.

### Tasks
- `POST /v1/tasks` — `{ board, title, description?, state?, external_provider?, external_id? }`. State defaults to board `initial_state`. Returns task. Emits `task.created`, then runs trigger policy on the initial state (entering the initial state counts as entering a state).
- `GET /v1/tasks?board=&state=&claimed=` — list.
- `GET /v1/tasks/:key` — task detail incl. latest context doc versions and last 5 runs.
- `GET /v1/tasks/:key/context` — `{ docs: [{ name, version, content }] }` (latest version per name).
- `POST /v1/tasks/:key/move` — `{ to, actor? }`. Validates transition against board state machine (allowed = `exit.to` plus `transitions[]` of current state; if a state declares neither, any move is allowed). Emits `task.state_changed`, runs trigger policy (may create a pending run, dedup-keyed by this event). 422 `invalid_transition` otherwise.
- `POST /v1/tasks/:key/claim` — `{ worker, ttl_seconds? }`. Claims this specific task if free or lease-expired or already held by the same worker (renewal). 409 if held by another.
- `POST /v1/tasks/:key/release` — `{ worker }`. Clears lease. Emits `task.released`.
- `POST /v1/tasks/:key/done` — `{ worker?, output? }`. Moves to the board's `done_state` (config) honoring transition rules, releases lease.
- `POST /v1/tasks/:key/comments` — `{ author, body, external_id? }`. Emits `comment.added`. Triggers waiting-on-human resume policy. If the task is Jira-linked and the author is not the adapter, the server mirrors the comment to Jira (see adapter-jira.md).
- `GET /v1/tasks/:key/comments`
- `POST /v1/tasks/:key/context` — `{ name, content, created_by }`. New version. Emits `context.attached`.

### Queues
- `POST /v1/queues/:state/next` — `{ board, worker, ttl_seconds? }`. Atomic claim-next (SKIP LOCKED, see data-model.md). 200 with task, or 204 when queue empty. Emits `task.claimed`.

### Runs
- `GET /v1/runs?status=&workflow=&task=` — list, newest first.
- `GET /v1/runs/:id`
- `POST /v1/runs/:id/start` — `{ worker }`. Atomic `pending → running` (update ... where status='pending'); 409 if already taken. Emits `run.started`.
- `POST /v1/runs/:id/finish` — `{ status: "succeeded"|"failed"|"waiting_on_human", output?, error? }`. Emits `run.finished` or `run.waiting_on_human`. `waiting_on_human` also releases the task lease (run ends, task parked without consuming lease).
- `POST /v1/tasks/:key/runs` — `{ workflow, workflow_config? }`. Manual run (CLI `agentboard run`). Dedup key uses the creating event id, so manual runs are never deduped against trigger runs.

### Events
- `GET /v1/events?since=<id>&task=<key>&type=` — JSON list (max 500).
- `GET /v1/events/stream?since=&task=&type=` — **SSE**. Each event: `id: <event_id>\ndata: <json>\n\n`. Heartbeat comment every 25s. Backfills from `since` then live-tails (poll Postgres every 1s — no LISTEN/NOTIFY in MVP).

### Misc
- `GET /health` — no auth, `{ ok: true }`.
- `GET /ui/*` — static control-plane UI (read-only).
- `POST /v1/webhooks/jira?secret=<WEBHOOK_SECRET>` — see adapter-jira.md. Secret query param instead of bearer auth (Jira can't set headers).

## Trigger policy (core, runs on every state entry)

1. Entered state has `on_enter.run_workflow` → insert run `pending` with dedup key `task_id:state_changed_event_id:workflow`. Unique-violation = duplicate delivery → silently skip.
2. Entered state has `on_enter.mode: queue` → nothing to do; tasks in that state are claimable.
3. `comment.added` on a task whose latest run is `waiting_on_human` → insert new run, same workflow, dedup key `task_id:comment_event_id:workflow`, `workflow_config.resume_from` = previous run id.
