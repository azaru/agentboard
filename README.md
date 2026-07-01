# AgentBoard

AgentBoard is a TypeScript control plane for teams that run their own coding
agents against existing work systems. It turns Jira/GitHub/Confluence work into
project-scoped tasks, prepares auditable context for a BYO runner, records the
exact context and verification evidence delivered to agents, and mirrors
external effects through retryable Postgres outboxes.

The project is intentionally a modular monolith: Postgres is the source of
truth, the server exposes a typed HTTP contract, adapters translate provider
payloads, and the runner owns local execution, git, verification, commit, push,
and PR handoff.

## Why This Exists

Coding agents are useful only when the surrounding system can answer three
questions:

- What work is this agent allowed to do?
- What context and decisions did it actually receive?
- What evidence proves the result was verified before moving forward?

AgentBoard focuses on that control-plane layer. It does not host agent models
or replace Jira/GitHub/Confluence. It coordinates them around a canonical model
of projects, tasks, runs, context, decisions, documentation, and external
effects.

## Architecture At A Glance

```text
                 Jira / GitHub / Confluence
                         ^
                         |
                  provider adapters
                         |
      CLI / UI -> Fastify HTTP API -> @agentboard/core -> Postgres
                         |                |
                         |                +-> event log, workflow, memory,
                         |                    run evidence, outbox jobs
                         |
                    @agentboard/api-client
                         |
                    BYO agent runner
                         |
          local worktree, agent command, verify, git push
```

### Packages

| Package | Responsibility |
| --- | --- |
| `@agentboard/contracts` | Public DTOs, wire schemas, artifact schemas, workflow config schemas. |
| `@agentboard/core` | Domain/application use cases, Postgres persistence, workflows, outbox, memory, run evidence. |
| `@agentboard/server` | Fastify composition root, auth, HTTP routes, presenters, static control-plane UI. |
| `@agentboard/api-client` | Typed client over the public HTTP contract. |
| `@agentboard/cli` | Human/CI command surface for tasks, runs, context, verification, and comments. |
| `@agentboard/runner` | Pull-based BYO runner that executes local agent commands in worktrees. |
| `@agentboard/adapter-kit` | Shared adapter helpers and import-boundary tests. |
| `@agentboard/adapter-jira` | Jira sync, webhook, transition, and comment mirror behavior. |
| `@agentboard/adapter-github-prs` | GitHub PR sync/webhook/comment/PR-open behavior. |
| `@agentboard/adapter-confluence` | Confluence documentation and design-decision publishing behavior. |

## Design Principles

- Project-scoped contracts: public task/runs APIs are scoped by project. Task
  keys are unique inside a project, not globally.
- Contracts first: public shapes live in `@agentboard/contracts`; server
  presenters and the API client validate against those schemas.
- Adapters are not domain owners: provider adapters translate payloads and call
  runtime ports; they do not mutate core tables directly.
- Postgres-native reliability: event log, leases, retries, dead letters, and
  outbox processing stay in Postgres for the MVP.
- Auditable agent work: runs store selected evidence, delivered context files,
  verification results, usage, artifacts, and external handoff state.

The active architecture decision log is in
[`.agents/decisions.md`](.agents/decisions.md). It is intentionally versioned
because many important tradeoffs are product/architecture decisions, not just
implementation details.

## Quickstart

Prerequisites:

- Node 22
- pnpm 10+
- Docker with Compose

```sh
corepack enable
pnpm install
pnpm db:up
cp .env.example .env
pnpm build
pnpm db:migrate:dev
pnpm create-key:dev -- --name dev --role admin
pnpm start:dev
```

`create-key` prints the raw API token once. Paste that token into the local UI
or export it for CLI use:

```sh
export AGENTBOARD_URL=http://localhost:4000
export AGENTBOARD_TOKEN=<token-from-create-key>
```

The local control-plane UI is served at:

```text
http://localhost:4000/ui/
```

Basic CLI smoke check:

```sh
node packages/cli/bin/agentboard.js --help
node packages/runner/bin/agentboard-runner.js --help
```

## Development Commands

```sh
pnpm build              # TypeScript project build
pnpm typecheck          # TypeScript project build with compact output
pnpm test:unit          # Unit tests only; no Postgres required
pnpm check              # Build + unit tests, used by CI
pnpm test               # Build + all Vitest files; integration tests self-skip without a test DB
pnpm test:integration   # Integration tests only; requires DATABASE_URL for a test database
pnpm db:up              # Start local pgvector Postgres on port 5433
pnpm db:migrate:dev     # Apply migrations using .env
pnpm start:dev          # Run the local HTTP server
pnpm outbox-worker      # Dedicated outbox worker process
```

Integration tests are guarded. They skip unless `DATABASE_URL` points to a
database whose name contains `test`, unless
`AGENTBOARD_ALLOW_NON_TEST_DATABASE=1` is set intentionally.

Example:

```sh
pnpm db:up
docker compose exec -T db dropdb --if-exists -U agentboard agentboard_test
docker compose exec -T db createdb -U agentboard agentboard_test
DATABASE_URL=postgres://agentboard:agentboard@localhost:5433/agentboard_test \
  pnpm test:integration
```

## Runner Contract

AgentBoard does not execute hosted agents. The runner pulls pending runs,
creates an isolated git worktree, writes `.agentboard/context.md` plus context
files, invokes a local command, runs verification, and reports the result.

The detailed shell contract, mutation policies, environment variables, usage
reporting, and executor examples are documented in
[examples/byo-agents/README.md](examples/byo-agents/README.md).

## Outbox And Background Effects

Post-commit external effects are enqueued in Postgres outbox tables:

- comment mirroring
- curated documentation publishing
- GitHub PR opening
- external work item transitions

Production-style deployments should run a dedicated worker:

```sh
pnpm outbox-worker
```

The HTTP server only enqueues work. Run `pnpm outbox-worker` alongside the
server in local and deployed environments; otherwise external systems will not
receive mirrored effects. Set `AGENTBOARD_OUTBOX_POLL_MS` on the worker process
to change its poll interval.

Dead-lettered jobs are exposed per project through:

- `GET /v1/projects/:id/outbox-issues`
- `POST /v1/projects/:id/outbox-issues/:jobId/retry`

## Security Model

- API access uses bearer tokens stored as hashes.
- Project-scoped tokens can restrict access to a single project.
- Worker tokens can also be scoped by capability.
- Integration credentials are encrypted server-side with
  `AGENTBOARD_CREDENTIALS_KEY`.
- Runner git credentials and agent provider credentials stay on the customer
  machine; the server receives run evidence, not local secrets.

The static development UI stores the bearer token in browser local storage and
uses a query token for SSE. That is acceptable for the current localhost/control
plane MVP, but it is a known hardening item before any internet-facing hosted
UI.

## Current Engineering Tradeoffs

This repository is built to show the real product shape, including tradeoffs:

- The `/ui` control-plane surface is currently static JavaScript served by the
  Fastify app. It is covered by contract-style tests, but the intended long-term
  direction is a typed React/Vite UI over `@agentboard/api-client`.
- Event rows persist `type` and JSON payloads. Public event DTOs are typed at
  the wire boundary, but a stricter internal event registry would make large
  refactors safer.
- Outbox workers are intentionally Postgres-native and hand-rolled for MVP
  volume. If throughput grows, the preferred upgrade path is a Postgres-native
  job library rather than Redis/Kafka by default.
- Some core use-case modules are still large because transaction boundaries and
  workflow side effects are explicit. Smaller vertical slices are the next
  maintainability improvement.

## Repository Hygiene

Useful checks before opening a PR or publishing a branch:

```sh
pnpm check
pnpm test:integration   # when a test Postgres database is available
git status --short
```

Do not commit `.env`, `runner.yaml`, generated `.agentboard/` data, local
worktrees, provider tokens, API keys, or mirrored customer documentation.
