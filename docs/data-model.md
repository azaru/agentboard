# Data model

Postgres is the only store: tasks, events, queues, dedup. No Redis, no external queues.

Canonical schema lives in `packages/core/migrations/*.sql`, applied in filename order by the migration runner (`packages/core/src/migrate.ts`), which records applied files in a `schema_migrations` table.

## Entities

### Board
A configured state machine. `config` holds the parsed DSL (JSON), `config_yaml` the original source. `next_task_seq` allocates task keys (`<BOARD-PREFIX>-<n>`; prefix = uppercased board name truncated to 4 chars, e.g. board `software-team` → `SOFT-1`).

### Task — the unit of business
- `key`: human/agent-facing id (`SOFT-12`). All API/CLI lookups use the key, never the uuid.
- `state`: logical state id from the board config (kebab-case, e.g. `ready-to-develop`). **State is logical, never a physical column.** Adapters map provider columns/statuses to these ids.
- `external_provider`/`external_id`: link to the provider issue (e.g. `jira` / `AB-7`). Unique together — one task per external issue.
- `claimed_by` + `lease_expires_at`: the lease. A task is claimable when `claimed_by is null OR lease_expires_at < now()`.

### Run — the unit of execution, audit and cost
A task in flight can have N runs. Statuses: `pending | running | succeeded | failed | waiting_on_human | cancelled`.
- `dedup_key`: **idempotency keystone.** Format `"<task_id>:<trigger_event_id>:<workflow>"`, unique constraint. Re-delivered webhooks / double card moves insert the same key and are rejected by Postgres — never two runs for one transition.
- `worker`: who claimed the run (runner worker name or CLI user).
- `output`: structured result reported by the worker (free-form JSON).

### Event — append-only log, source of truth for reconciliation
Never updated or deleted. Types (string constants in core):
`task.created`, `task.state_changed`, `task.claimed`, `task.released`, `task.lease_expired`,
`run.created`, `run.started`, `run.finished`, `run.waiting_on_human`,
`comment.added`, `context.attached`, `board.config_applied`, `webhook.received`.
`payload` carries type-specific data; `task.state_changed` payload includes `{ from, to }`. The event id of a `task.state_changed` is the `trigger_event_id` used in run dedup keys.

### ContextDoc — versioned context attached to a task
`(task_id, name, version)` unique; attaching the same name again creates version+1. On claim, the worker receives the latest version of each doc. This is the clarification artifact pipeline: each column enriches the context the next worker receives.

### Comment
Bidirectional channel. `external_id` (e.g. Jira comment id) dedups webhook re-deliveries via the `(task_id, external_id)` unique constraint.

### ApiKey
`token_hash` = sha256 hex of the raw token (raw shown once at creation, format `ab_<32 hex>`). Roles: `admin` (everything), `worker` (claim/move/comment/attach/runs), `adapter` (create tasks, webhooks, comments).

## Queue semantics

Claim-next is one atomic statement:

```sql
update tasks set claimed_by = $worker, lease_expires_at = now() + $ttl
where id = (
  select id from tasks
  where board_id = $board and state = $state
    and (claimed_by is null or lease_expires_at < now())
  order by created_at
  for update skip locked
  limit 1
)
returning *;
```

`for update skip locked` makes concurrent claims safe without external locking. Default lease TTL 60 min, renewable via re-claim by the same worker. Expired leases are reaped lazily (any claim attempt treats expired as free) — no background job in the MVP.
