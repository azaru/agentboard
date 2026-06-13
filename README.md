# AgentBoard

AgentBoard is a task OS where boards are frontends and agents/humans are interchangeable workers — a headless agentic task orchestrator with a canonical task model, configurable state machine, append-only event log, and a pull-queue lease system, exposing a structured CLI that shell-capable agents (Claude Code, Codex) can use without any extra integration.

## Architecture

```
┌─────────────────────────────────────────────┐
│  Adapters (input / output)                  │
│  Jira │ Trello │ GitHub │ Linear │ own UI   │
└──────────────┬──────────────────────────────┘
               │ sync engine
┌──────────────▼──────────────────────────────┐
│  CORE (headless)                            │
│  - Canonical Task Model (Postgres)          │
│  - State machine (configurable, declarative)│
│  - Event log (append-only)                  │
│  - Trigger/Policy engine                    │
│  - Queue manager (claim / lease / release)  │
└──────┬───────────────┬──────────────────────┘
       │ API REST+SSE  │ events
┌──────▼──────┐  ┌─────▼────────────────────┐
│  CLI        │  │  Runners (external)      │
│ (dev local) │  │  self-hosted / managed   │
└─────────────┘  └──────────────────────────┘
```

Key pattern: `external_event → normalize → core_event → policy → action`

## Quickstart

**Prerequisites:** Docker, Node 22, npm 10+.

```sh
# 1. Start the database (Postgres on port 5433)
docker compose up -d db

# 2. Install dependencies
npm install

# 3. Build all packages
npm run build

# 4. Run migrations
npm run db:migrate

# 5. Create an admin API key (printed once — save it)
npm run create-key -- --name dev --role admin

# 6. Start the server (default port 4000)
AGENTBOARD_TOKEN=<token-from-step-5> npm run server
```

**CLI** — either link globally or call directly:

```sh
# Option A: link (makes `agentboard` available anywhere)
npm link packages/cli

# Option B: call directly
node packages/cli/bin/agentboard.js --help
```

**Apply the default template and create your first task:**

```sh
export AGENTBOARD_URL=http://localhost:4000
export AGENTBOARD_TOKEN=<token>
export AGENTBOARD_BOARD=software-team

# Initialize from the software-team template (writes agentboard.yaml + AGENTS.md)
agentboard init --template software-team

# Apply the board config to the server
agentboard apply agentboard.yaml

# Create a task via the API
curl -s -X POST $AGENTBOARD_URL/v1/tasks \
  -H "Authorization: Bearer $AGENTBOARD_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"board":"software-team","title":"Add dark mode toggle"}' | jq .

# Claim the next queued task (once a task reaches ready-to-develop)
agentboard next --claim

# Mark work done
agentboard done <KEY>
```

## Environment variables

| Variable | Default | Description |
|---|---|---|
| `DATABASE_URL` | — | Postgres connection string |
| `PORT` | `4000` | HTTP server port |
| `AGENTBOARD_URL` | `http://localhost:4000` | CLI / runner server URL |
| `AGENTBOARD_TOKEN` | — | API key for CLI / runner |
| `AGENTBOARD_WORKER` | `os.userInfo().username` | Worker name for claims |
| `AGENTBOARD_BOARD` | — | Default board name for CLI |
| `AGENTBOARD_DEV_TOKEN` | — | Bootstrap admin token (only while `api_keys` table is empty) |
| `JIRA_BASE_URL` | — | Jira Cloud base URL (`https://yourorg.atlassian.net`) |
| `JIRA_EMAIL` | — | Jira service account email |
| `JIRA_API_TOKEN` | — | Jira API token |
| `JIRA_WEBHOOK_SECRET` | — | Shared secret for `POST /v1/webhooks/jira` |

## Package layout

| Package | Description |
|---|---|
| `packages/core` | Canonical task model, state machine, event log, queue/lease, DSL parser/validator, migrations |
| `packages/server` | Fastify REST + SSE server; trigger policy; Jira webhook handler; static control-plane UI |
| `packages/cli` | `agentboard` binary — structured output (`--json`), semantic exit codes, NDJSON streaming |
| `packages/runner` | Daemon that polls pending runs, creates isolated git worktrees, executes workflow commands |
| `packages/adapter-jira` | Jira Cloud sync: inbound webhook normalization + outbound comment mirroring |

## Documentation

| Doc | Contents |
|---|---|
| [`docs/dsl.md`](docs/dsl.md) | Board DSL — all 6 primitives, validation rules, in-flight migration |
| [`docs/api.md`](docs/api.md) | REST + SSE API contract |
| [`docs/cli.md`](docs/cli.md) | CLI commands, exit codes, output format |
| [`docs/data-model.md`](docs/data-model.md) | Postgres schema, queue semantics |
| [`docs/runner.md`](docs/runner.md) | Runner loop, worktree isolation, waiting-on-human handshake |
| [`docs/adapter-jira.md`](docs/adapter-jira.md) | Jira Cloud adapter — webhook pipeline, comment mirroring |
| [`docs/ui.md`](docs/ui.md) | Control-plane UI — runs, queues, event tail, config view |
| [`docs/core-api.md`](docs/core-api.md) | `@agentboard/core` TypeScript API surface |
| [`decisions.md`](decisions.md) | Architectural decision log |
| [`agentboard-diseno-arquitectura.md`](agentboard-diseno-arquitectura.md) | Original design document (Spanish) |

## Templates

`templates/software-team.yaml` — the default template. Includes the full clarification pipeline (`intake → clarify-business → clarify-technical → ready-to-develop → in-progress → review → done`) with annotated YAML comments explaining every DSL primitive. Use it as the starting point for any software team board.
