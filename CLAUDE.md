# AgentBoard policy for Claude Code

AgentBoard is a pre-production Product Reset control plane. Treat architecture
and code as first-class product output. SOLID, DRY, explicit ownership, and
clean boundaries are non-negotiable. Retired shapes have no compatibility
obligation; make one canonical model and migrate active consumers.

Claude Code is the supervisor, orchestrator, and validator. Use Luna at maximum
effort for implementation subagents when delegation is available, provide the
real consumer graph and boundary rules, and review their work before delivery.
Preserve context between slices. Commit completed requests richly unless the
user forbids committing, and stage only the requested files.

## Product Reset architecture

The product has exactly two primitives:

1. `CollaborativeEdit`: a human-agent conversation for
   `business_refinement` or `technical_resolution`, ending in an approved Jira
   patch.
2. `Execution`: work on an approved Jira issue and its repository context, with
   `implementation` as the first stage.

Jira is the system of record and the only approved artifact. Confluence is
read-only context. The customer owns agents, model credentials, local clones,
and source code; the control plane receives identities and structured results.

Active consumers and boundaries:

- React/Vite in `packages/web` is the typed `/ui` consumer.
- `packages/api-client` owns typed HTTP calls and delegates shapes to
  `packages/contracts`.
- `packages/runner` is the customer-side pairing, lease, local repository
  verification, command execution, and Product Reset result client.
- Jira, Confluence, and GitHub packages translate provider payloads only. Their
  current operations are Jira read/patch/workspace-link, Confluence page reads,
  and GitHub repository identity reads.
- Server HTTP code authenticates, parses, serializes, and composes. The
  Product Reset outbox worker owns durable Jira effects outside HTTP.
- Core owns Product Reset policy/orchestration, project and integration use
  cases, credentials/auth, and PostgreSQL persistence. DB-bound exports belong
  to `@agentboard/core/infra`.

Core ports stay neutral: no Fastify, server imports, or provider-package
imports. Adapters stay DB-free. Server composition may decrypt enabled project
integrations, choose provider connections, build the workspace URL, and wire
adapter functions to core ports. Product policy, transitions, leases,
fencing, idempotency, and transaction boundaries stay in core.

## HTTP route and auth rules

Handlers are thin transport boundaries. They use a contract schema, call one
core case of use, serialize the canonical DTO, and map known errors. They do
not contain SQL or Product Reset decisions.

For a new project-scoped route, create
`packages/server/src/http/routes/project<Name>.ts`, export
`registerProject<Name>Routes`, add its key to `ROUTE_PERMISSIONS` in
`packages/server/src/http/auth.ts`, and wire it from
`registerProjectRoutes` or `registerProductResetRoutes`. Use `auth(...)` as the
pre-handler, `getAuth(req)` for identity, and `requireProjectAccess` for scope.
Product Reset actors come from `productResetActor`; request bodies never choose
the actor. Parse/serialize with `@agentboard/contracts` and map core errors in
the HTTP boundary.

Never send a Fastify reply from a transaction callback. Await commit first,
then call `reply.send()` so injected requests observe committed data.

## Consumer migration and validation

Before changing contracts, routes, provider calls, job payloads, or runner
results, audit with `rg` and file reads across web, `api-client`, runner,
server routes/auth/worker, adapters, core PG, contract tests, and the walking
skeleton. Change contracts, core ports/use cases/infra, composition, adapters,
client, web, runner, and tests together. Do not leave aliases or parallel
models to postpone migration.

Verified gotchas:

- `packages/core/src/migrate.ts` resolves its migration directory from
  `import.meta.url`; preserve that so `node dist/migrate.js` is cwd-independent.
- Detect a PostgreSQL pool with `'totalCount' in db`; `connect` is shared by
  pools and clients.
- Normalize Atlassian credentials with `normalizeAtlassianBaseUrl` at every
  `credentials.baseUrl` use in both Atlassian adapters.
- PostgreSQL tests are `*.integration.test.ts`, use a database name containing
  `test`, and skip without a test `DATABASE_URL`. Pure tests are `*.test.ts`;
  Vitest uses `fileParallelism: false` and a 30-second timeout.

Required gates for a completed slice:

```sh
pnpm build
pnpm --filter @agentboard/web build
pnpm test:unit              # 213+ expected
pnpm db:migrate              # test database only
pnpm test:integration        # all integration suites
node scripts/render-architecture.mjs --check
git diff --check
```

Report every skipped or blocked gate. Inspect the working tree first, preserve
other contributors' dirty files, stage an explicit list, and hand off the
commit hash plus changed/removed files and consumer migrations.
