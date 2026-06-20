# CLI Contract

The CLI is the worker/admin interface for agents, runners, and local development. It is not the primary SaaS customer onboarding UI.

**The worker protocol is invariant**: claim/lease, idempotency, event log, output format never change per project; only the state graph and workflows are configurable.

Binary: `agentboard`. Config via env: `AGENTBOARD_URL` (default `http://localhost:4000`), `AGENTBOARD_TOKEN`, `AGENTBOARD_WORKER` (default `os.userInfo().username`), `AGENTBOARD_BOARD` (legacy/default project-like board name). Flags `--url/--token/--worker/--board` override env.

SaaS direction: add `--project` / `AGENTBOARD_PROJECT` aliases and prefer project language. Keep `--board` as compatibility while current API routes still use boards.

## Output

- `--json` on every command → machine-readable JSON on stdout, one object (or NDJSON for `watch`). Errors as `{ "error": { "code", "message } }` on stdout, plus exit code.
- Without `--json`: terse human tables/lines.

## Exit codes (semantic, stable)

| Code | Meaning |
|---|---|
| 0 | success (incl. `next` with empty queue: prints `null` in JSON mode) |
| 1 | server/network/unexpected error |
| 2 | usage error |
| 3 | not found |
| 4 | conflict (claim lost, lease held by another worker) |
| 5 | invalid state transition |
| 6 | config validation failed |

## Commands

```
agentboard list [--state <s>] [--mine]            # tasks on the board
agentboard next [--column <state>] [--claim] [--ttl <min>]
                                                  # peek or atomically claim next queued task
agentboard show <KEY>                             # task detail + latest runs
agentboard context <KEY>                          # print context docs (the distilled spec a worker needs)
agentboard claim <KEY> [--ttl <min>]              # claim/renew specific task
agentboard release <KEY>
agentboard move <KEY> <state>
agentboard done <KEY> [--output <json>]
agentboard comment <KEY> <body...>
agentboard attach <KEY> <file> [--name <doc-name>]  # context doc; name defaults to basename
agentboard run <KEY> --workflow <name> [--config <json>]
agentboard watch <state> --json                   # NDJSON stream of events (SSE client), one event per line
agentboard validate [file]                        # admin/dev: validate workflow template/import YAML; exit 6 on errors
agentboard apply [file]                           # admin/dev: import workflow YAML into current compatibility board API
agentboard init [--template software-team]       # admin/dev: export/scaffold template YAML + AGENTS.md worker notes
```

`next --claim` semantics: POST `/v1/queues/:state/next`; `--column` defaults to the first `mode: queue` state in the board config (fetched from server). On claim, also prints the task context inline (JSON: `{ task, context }`) — the worker gets the distilled context, not the raw ticket.

`agentboard init` is not a SaaS customer onboarding flow. It writes `AGENTS.md` and template YAML for local development/admin import. Shell-capable agents (Claude Code, Codex) should rely on the stable worker commands and JSON outputs.

## Implementation notes

- Plain `fetch` against the REST API; no SDK package.
- `watch`: consume `GET /v1/events/stream` SSE, re-emit each event as one NDJSON line on stdout, flush per line. Reconnect with `since=<last id>` on drop.
- All times printed as ISO 8601.
