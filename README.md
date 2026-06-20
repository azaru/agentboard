# AgentBoard

AgentBoard is a SaaS orchestration layer for existing work systems. Customers connect Jira, GitHub, Linear, or similar tools; AgentBoard mirrors work into a canonical task model, then coordinates humans and agents through configurable state machines, an append-only event log, runs, context, and pull-queue leases. The product surface is UI/API-first; the CLI is a worker/admin tool for shell-capable agents and local development.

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

**Prerequisites:** Docker, Node 22, pnpm 10+.

```sh
# 1. Start the database (Postgres on port 5433)
pnpm db:up

# 2. Install dependencies
corepack enable
pnpm install

# 3. Configure local env
cp .env.example .env
# Replace AGENTBOARD_CREDENTIALS_KEY before storing real client credentials.

# 4. Build all packages
pnpm build

# 5. Run migrations
pnpm db:migrate:dev

# 6. Create an admin API key (printed once — save it)
pnpm create-key:dev -- --name dev --role admin

# 7. Start the dev server (default port 4000)
pnpm start:dev
```

For active development, run the dev server. It starts TypeScript watch and restarts the server when compiled files change:

```sh
pnpm start:dev
```

Run `pnpm db:migrate:dev` only when migrations need to be applied.

**CLI** — either link globally or call directly:

```sh
# Option A: link (makes `agentboard` available anywhere)
pnpm --filter @agentboard/cli link --global

# Option B: call directly
node packages/cli/bin/agentboard.js --help
```

**Create a project and first task**

Use `/ui` for local dogfood: first create a project from a workflow template, then connect Jira/GitHub PR integrations from the Integrations tab. External status/event maps belong to each integration config, not to project creation. Until external discovery is implemented, edit the integration config after creating the integration to map Jira statuses or GitHub PR events. For local webhooks, expose your server with a public tunnel and register the resulting URLs in Jira/GitHub.

Jira's `projectKey` is the visible Jira project key, for example `AB` in issue keys such as `AB-123`. It is not an API token. Jira/GitHub API tokens and webhook secrets are stored as encrypted per-integration credentials; they do not belong in server `.env` because every customer/project can have different credentials.

The same flow is available through the API:

```sh
export AGENTBOARD_URL=http://localhost:4000
export AGENTBOARD_TOKEN=<token>

# Create a project from the built-in workflow template.
curl -s -X POST $AGENTBOARD_URL/v1/projects \
  -H "Authorization: Bearer $AGENTBOARD_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Software Team","templateKey":"software-team"}' | jq .

# Then add integrations. credentials is write-only: responses only expose hasCredentials.
curl -s -X POST $AGENTBOARD_URL/v1/projects/software-team/integrations \
  -H "Authorization: Bearer $AGENTBOARD_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"provider":"jira","config":{"projectKey":"AB","statusMap":{"Backlog":"intake"}},"credentials":{"baseUrl":"https://yourorg.atlassian.net","email":"agent@example.com","apiToken":"<jira-token>","webhookSecret":"<jira-webhook-secret>"}}' | jq .

curl -s -X POST $AGENTBOARD_URL/v1/projects/software-team/integrations \
  -H "Authorization: Bearer $AGENTBOARD_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"provider":"github_prs","name":"github","config":{"repositories":[{"repository":"acme/api","title":"Backend API","url":"https://github.com/acme/api","description":"Main backend service","stateMap":{"opened":"in-progress","ready_for_review":"review","merged":"done","closed":"done"}},{"repository":"acme/web","title":"Web App","url":"https://github.com/acme/web","description":"Customer-facing UI","stateMap":{"opened":"in-progress","ready_for_review":"review","merged":"done","closed":"done"}}]},"credentials":{"token":"<github-token>","webhookSecret":"<github-webhook-secret>"}}' | jq .

# Create a task via the current compatibility API.
curl -s -X POST $AGENTBOARD_URL/v1/tasks \
  -H "Authorization: Bearer $AGENTBOARD_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"board":"software-team","title":"Add dark mode toggle"}' | jq .

# Claim the next queued task once it reaches a queue state.
node packages/cli/bin/agentboard.js --board software-team next --claim

# Mark work done
node packages/cli/bin/agentboard.js --board software-team done <KEY>
```

## Environment variables

| Variable | Default | Description |
|---|---|---|
| `DATABASE_URL` | — | Postgres connection string |
| `PORT` | `4000` | HTTP server port |
| `AGENTBOARD_URL` | `http://localhost:4000` | CLI / runner server URL |
| `AGENTBOARD_TOKEN` | — | API key for CLI / runner |
| `AGENTBOARD_WORKER` | `os.userInfo().username` | Worker name for claims |
| `AGENTBOARD_BOARD` | — | Optional CLI default project/legacy board name. Do not put this in server `.env`; UI selection is stored client-side. |
| `AGENTBOARD_DEV_TOKEN` | — | Bootstrap admin token (only while `api_keys` table is empty) |
| `AGENTBOARD_CREDENTIALS_KEY` | — | 32-byte AES-GCM key used to encrypt per-integration credentials at rest. This is server infrastructure config, not a client token. |

Jira/GitHub client credentials are configured per project integration through `/ui` or the project integration API. Do not put customer Jira API tokens, GitHub tokens, or webhook secrets in server `.env`.

## Package layout

| Package | Description |
|---|---|
| `packages/core` | Canonical task model, state machine, event log, queue/lease, DSL parser/validator, migrations |
| `packages/server` | Fastify REST + SSE server; trigger policy; adapter webhook registration; static control-plane UI |
| `packages/cli` | `agentboard` binary — structured output (`--json`), semantic exit codes, NDJSON streaming |
| `packages/runner` | Daemon that polls pending runs, creates isolated git worktrees, executes workflow commands |
| `packages/adapter-jira` | Jira Cloud sync: inbound webhook normalization + outbound comment mirroring |
| `packages/adapter-github-prs` | GitHub pull request sync: inbound webhook normalization + outbound comment mirroring |

## Documentation

| Doc | Contents |
|---|---|
| [`docs/saas-model.md`](docs/saas-model.md) | SaaS product model and project/template direction |
| [`docs/dsl.md`](docs/dsl.md) | Workflow template DSL — primitives, validation rules, in-flight migration |
| [`docs/api.md`](docs/api.md) | REST + SSE API contract |
| [`docs/cli.md`](docs/cli.md) | CLI commands, exit codes, output format |
| [`docs/data-model.md`](docs/data-model.md) | Postgres schema, queue semantics |
| [`docs/runner.md`](docs/runner.md) | Runner loop, worktree isolation, waiting-on-human handshake |
| [`docs/adapter-jira.md`](docs/adapter-jira.md) | Jira Cloud adapter — webhook pipeline, comment mirroring |
| [`docs/adapter-github-prs.md`](docs/adapter-github-prs.md) | Planned GitHub pull request adapter behaviour |
| [`docs/ui.md`](docs/ui.md) | Control-plane UI — runs, queues, event tail, config view |
| [`docs/core-api.md`](docs/core-api.md) | `@agentboard/core` TypeScript API surface |
| [`decisions.md`](decisions.md) | Architectural decision log |
| [`agentboard-design-architecture.md`](agentboard-design-architecture.md) | Original design document |

## Templates

`templates/software-team.yaml` — built-in workflow template source. It includes the full clarification pipeline (`intake → clarify-business → clarify-technical → ready-to-develop → in-progress → review → done`) with annotated YAML comments explaining every DSL primitive. In the SaaS product, customers should select templates in UI/API; they should not manage these YAML files directly.
