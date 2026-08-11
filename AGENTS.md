# AgentBoard engineering policy

AgentBoard is a pre-production Product Reset control plane. Code and
architecture are first-class product output. SOLID, DRY, explicit ownership,
and clean code are mandatory. There is no production compatibility obligation:
use one canonical model and migrate active consumers instead of adding aliases,
dual models, flags, or transitional APIs.

Codex is the supervisor, orchestrator, and validator. Use Luna at maximum
effort for implementation subagents when delegation is available; give them
the real consumer graph and boundary rules, then review their diff and gates.
Preserve context between slices. Finish completed work with a rich commit
unless the user says not to commit, and never stage another contributor's dirty
files.

## Product boundary

The product has two primitives:

- `CollaborativeEdit` coordinates a human-agent conversation for
  `business_refinement` or `technical_resolution`, then publishes an approved
  Jira patch.
- `Execution` acts on an approved Jira issue and its repository context; the
  first stage is `implementation`.

Jira is the system of record and the only approved artifact. AgentBoard keeps
the collaboration state and pending patch required for publication; it is not a
second ticket, specification, or documentation store. Confluence is read-only
context. Agents, model credentials, local paths, and source code remain on the
customer host.

The active consumer graph is:

- `packages/web`: typed React/Vite control-plane UI served at `/ui`.
- `packages/api-client`: typed project, integration, runner, and Product Reset
  HTTP client.
- `packages/runner`: customer-hosted, project-scoped and capability-scoped
  pairing, lease, local repository verification, command execution, and result
  client.
- `packages/adapter-jira`, `packages/adapter-confluence`, and
  `packages/adapter-github-prs`: provider boundaries. They expose Jira issue
  read/patch/workspace-link, Confluence page read, and GitHub repository
  identity operations respectively.
- `packages/server`: Fastify transport/auth/serialization/composition plus the
  separate Product Reset Jira outbox worker.
- `packages/contracts`: public `projectAdmin`, `apiError`, and `product-reset/*`
  schemas and types.
- `packages/core`: application policy, Product Reset orchestration, projects,
  integrations, auth, credentials, and PostgreSQL persistence. DB types,
  factories, and PG primitives are exported through
  `@agentboard/core/infra`.

Keep dependencies inward: contracts are transport-neutral; core imports no
Fastify or provider package; adapters import neither core nor PostgreSQL; and
server routes own no product policy. Server composition may select enabled
encrypted integrations, normalize provider wiring, build workspace URLs, and
construct core ports. Core owns authorization decisions, transitions, fencing,
idempotency, transactions, and orchestration.

## HTTP and authentication

Fastify handlers authenticate, parse a contract schema, delegate one core case
of use, serialize the result, and map known errors. They do not implement
Product Reset policy or SQL.

For a new project-scoped route:

1. Add `packages/server/src/http/routes/project<Name>.ts` with
   `registerProject<Name>Routes`.
2. Add its permission to `ROUTE_PERMISSIONS` in
   `packages/server/src/http/auth.ts`.
3. Wire it from `registerProjectRoutes` or `registerProductResetRoutes` in the
   owning composition.
4. Use `auth(...)` as pre-handler and `requireProjectAccess` for project scope.
   `getAuth(req)` is the authenticated identity; Product Reset maps it through
   `productResetActor` and never accepts an actor from the request body.
5. Parse and serialize with `@agentboard/contracts`; map core errors in the
   HTTP error boundary.

Never call `reply.send()` from a transaction callback. Collect the payload,
await commit, and send after the transaction returns so injected requests see
committed state.

## Cross-package changes

Before changing a schema, route, provider operation, job payload, or runner
result, audit real consumers with `rg` and file reads: server routes/auth and
worker, `api-client`, web screens/tests, runner Product Reset code, provider
adapters, core PG tests, contract tests, and the walking skeleton. A producer-
only refactor is incomplete.

The usual migration order is contracts → core application/ports and PG infra →
server composition/routes/worker → adapters → typed client → web and runner →
focused and integration tests. Update or remove every consumer in the same
change. Do not preserve a retired shape only to defer its migration.

Provider HTTP/auth/payload translation belongs in the provider adapter and is
exposed as a small core port. Adapters do not know Fastify, core tables, or
Product Reset transitions.

## Confirmed gotchas

- `packages/core/src/migrate.ts` resolves migrations relative to its own
  `import.meta.url`; preserve that so `node dist/migrate.js` works from any
  current directory.
- Distinguish `pg.Pool` from `pg.PoolClient` with `'totalCount' in db`.
  `connect` exists on both.
- `normalizeAtlassianBaseUrl(raw)` in the Jira and Confluence adapters reduces
  Atlassian URLs to their origin and strips trailing slashes elsewhere. Apply
  it at every `credentials.baseUrl` consumption, not only while parsing.
- Missing credentials, provider skips, and ambiguous provider results are not
  successful Jira outbox effects.

## Tests and delivery gates

Pure logic tests run in `*.test.ts`. PostgreSQL tests belong in
`*.integration.test.ts`, require a `DATABASE_URL` whose database name contains
`test`, and skip without that URL. Never point them at the normal development
database. Vitest uses `fileParallelism: false` and a 30-second timeout because
the shared PostgreSQL fixture is stateful.

```sh
pnpm build
pnpm --filter @agentboard/web build
pnpm test:unit              # 213+ unit tests expected
pnpm db:migrate              # test database only
pnpm test:integration        # all Product Reset integration suites
node scripts/render-architecture.mjs --check
git diff --check
```

Report skipped or environment-blocked gates explicitly. Inspect
`git status --short` before editing, preserve other contributors' dirty files,
stage an explicit file list, and hand off the commit hash, changed/removed
files, consumer migrations, and exact gate results. Do not use destructive
repository-wide commands.
