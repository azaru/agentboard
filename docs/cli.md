# CLI contract

The CLI is the primary interface for agents and devs. **The protocol is invariant**: claim/lease, idempotency, event log, output format never change per board; only the state graph and workflows are configurable.

Binary: `agentboard`. Config via env: `AGENTBOARD_URL` (default `http://localhost:4000`), `AGENTBOARD_TOKEN`, `AGENTBOARD_WORKER` (default `os.userInfo().username`), `AGENTBOARD_BOARD` (default board name). Flags `--url/--token/--worker/--board` override env.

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
agentboard validate [file]                        # validate DSL yaml (default ./agentboard.yaml); exit 6 on errors
agentboard apply [file]                           # validate + apply to server
agentboard init [--template software-team]       # write agentboard.yaml from template + AGENTS.md documenting this contract
```

`next --claim` semantics: POST `/v1/queues/:state/next`; `--column` defaults to the first `mode: queue` state in the board config (fetched from server). On claim, also prints the task context inline (JSON: `{ task, context }`) — the worker gets the distilled context, not the raw ticket.

`agentboard init` writes `AGENTS.md` (a generated cheat-sheet of these commands, exit codes and the claim→work→done loop) so shell-capable agents (Claude Code, Codex) can use the board with zero extra integration.

## Implementation notes

- Plain `fetch` against the REST API; no SDK package.
- `watch`: consume `GET /v1/events/stream` SSE, re-emit each event as one NDJSON line on stdout, flush per line. Reconnect with `since=<last id>` on drop.
- All times printed as ISO 8601.
