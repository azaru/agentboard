# AgentBoard

> **Side project.** AgentBoard is a personal project built to learn and
> experiment with AI-assisted development (much of the code, specs, and
> architecture docs were produced with coding agents under human supervision).
> It is pre-production and not intended for real use; expect rough edges and
> breaking changes, and no support is offered.

AgentBoard is a project-scoped control plane for client-owned agents that
improve Jira tickets with context from Confluence and GitHub repositories.
Jira remains the system of record and the only approved artifact. AgentBoard
stores the collaboration needed to coordinate the work, then updates Jira
only after a human approves the visible patch.

The agent never runs in AgentBoard. A runner installed in the customer
environment claims jobs, reads mapped repositories locally, invokes the
customer's configured command, and returns structured questions or proposals.

## MVP flow

1. Connect Jira, Confluence, and GitHub to a project.
2. Pair a customer-hosted runner and map one or more GitHub repositories to
   local clones.
3. Start a `business_refinement` or `technical_resolution` collaborative edit
   for a Jira issue.
4. AgentBoard adds one stable link to the session workspace in Jira.
5. The runner reads the Jira issue, selected Confluence pages, and repository
   metadata/context, then asks questions or proposes a Jira patch.
6. People answer questions in the AgentBoard workspace rather than Jira
   comments.
7. The workspace shows the summary, description, labels, and permitted custom
   field diff. Approval checks the Jira revision before publishing.

The later `implementation` primitive reuses the same project-scoped runner,
repository mappings, leases, and job protocol.

## Architecture

```text
Jira / Confluence / GitHub
            │ provider adapters
            ▼
Typed React UI ── Fastify API ── @agentboard/core ── PostgreSQL
       │                                  │
       │                                  └─ durable jobs and Jira outbox
       ▼
Customer-hosted Product Reset runner ── local repositories and agent command
```

| Package | Responsibility |
| --- | --- |
| `@agentboard/contracts` | Strict DTOs and Product Reset wire schemas. |
| `@agentboard/core` | Product policy, project/integration management, persistence, leasing, and Jira outbox. |
| `@agentboard/server` | Fastify HTTP/auth/composition root and `/ui` serving. |
| `@agentboard/web` | Responsive typed React/Vite workspace and project setup UI. |
| `@agentboard/api-client` | Typed project, integration, runner, and Product Reset client. |
| `@agentboard/runner` | Customer-side pairing, polling, local repository verification, and command execution. |
| `@agentboard/adapter-kit` | Provider-independent adapter helpers. |
| `@agentboard/adapter-jira` | Jira read, diff, optimistic update, and workspace-link operations. |
| `@agentboard/adapter-confluence` | Read-only Confluence context. |
| `@agentboard/adapter-github-prs` | GitHub repository identity verification. |

## Quickstart

Prerequisites: Node 22, pnpm 10+, and Docker with Compose.

```sh
corepack enable
pnpm install
pnpm db:up
cp .env.example .env
pnpm db:migrate:dev
pnpm create-key:dev -- --name dev --role admin
pnpm start:dev
```

Open `http://localhost:4000/ui/` and paste the admin token into the login
screen. The UI keeps that token in `sessionStorage` only; it is never read from
the URL or `localStorage`.

For a production-style server process, build both output trees before starting
the server:

```sh
pnpm build
pnpm --filter @agentboard/web build
pnpm server
```

Run the dedicated Product Reset outbox worker in another process:

```sh
pnpm outbox-worker
```

The worker is required to deliver Jira workspace links and approved Jira
updates. It does not execute the agent command.

## Customer runner

The pairing, configuration, command contract, private repository mappings, and
security guidance are documented in
[`packages/runner/README.md`](packages/runner/README.md).

The important boundary is simple: local checkout paths, git credentials, and
model/provider credentials stay on the customer host. AgentBoard receives
provider identities and structured results, never source-code bodies or local
secrets.

## Development commands

```sh
pnpm build              # TypeScript project build
pnpm --filter @agentboard/web build # Type-check + Vite bundle at packages/web/dist
pnpm typecheck          # TypeScript project build with compact output
pnpm test:unit          # Unit tests only; no Postgres required
pnpm check              # Build + unit tests
pnpm test               # Build + all Vitest files
pnpm test:integration   # Guarded integration tests with a test database
pnpm db:up              # Start local PostgreSQL
pnpm db:migrate:dev     # Apply migrations using .env
pnpm start:dev          # Build TS + web, then watch TS, Vite, and the HTTP server
pnpm server              # Serve production output; build both TS and web first
pnpm outbox-worker      # Run the Product Reset outbox worker
```

`pnpm build` builds the TypeScript project graph; it intentionally does not
bundle the private Vite application. `pnpm start:dev` runs that TypeScript
build and `pnpm --filter @agentboard/web build` in order before starting its
watchers, so it works from a clean checkout. For a production-style server,
run both build commands explicitly before `pnpm server`; the server serves the
prebuilt application from `packages/web/dist`.

Integration tests skip unless `DATABASE_URL` points at a test database, unless
`AGENTBOARD_ALLOW_NON_TEST_DATABASE=1` is explicitly set.

## Security and retention

- API tokens are stored as hashes and sent as bearer tokens.
- Project and runner tokens are project- and capability-scoped.
- Provider credentials are encrypted server-side and are cleared from setup
  forms after submission.
- Jira is the only approved artifact; AgentBoard does not become a ticket/spec
  or documentation store.
- Conversation turns and the pending patch may remain for coordination and
  audit. Approved ticket content is read back from Jira.

The active product decisions are in [`.agents/decisions.md`](.agents/decisions.md).
