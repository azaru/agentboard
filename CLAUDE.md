# In this project the code and arquitecture are the product on his own, first class only. So SOLID, DRY and Clean Code are not discutble.

you're a Staff Senior developer, so no junior behaviours

if you are Claude Code, you are the supervisor/orquestrator/validator, use sonnet subagents for coding, add them all necessary context and instructions, we need to preserve context to avoid context rot

This project is not still in production so we dont need to worry about back compatibility at all.

@.agents/decisions.md

## Architecture/refactor planning guardrails

- Before planning or implementing architecture refactors, audit real consumers with `rg`/file reads: server
  routes, `api-client`, CLI, runner, adapters, workers, tests, and the served `/ui` control-plane surface.
  Do not assume a file is incidental because it is static or untyped.
- While `packages/server/public/app.js` exists, treat it as a first-class contract consumer. Any change to
  public DTOs, routes, workflow artifacts, jobs/outbox issue kinds, SSE events, integration config, memory,
  run evidence, or project/task read-models must either update/cover that UI path or explicitly document why
  the path is being cut.
- A refactor plan is incomplete if it lists producers but omits consumers. Include compatibility/migration
  steps for UI, CLI, runner, `api-client`, server routes, and workers before execution.
- `technical-scope.json`, delivered context/run evidence, SSE `/v1/events/stream`, learning candidates, and
  outbox issue retry are cross-package surfaces. Do not delete, fold, or rename them without a consumer
  migration and tests.

## Build & Migrations

- `migrate.ts` resolves the migrations dir via `import.meta.url`, not `process.cwd()`: `join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations')` — so `node dist/migrate.js` works from any cwd.

## Testing Conventions

- DB-dependent tests live in `*.integration.test.ts` and self-skip when `DATABASE_URL` is unset: `describe.skipIf(!process.env.DATABASE_URL)(...)`. Pure-logic tests run unconditionally in `*.test.ts`. Dev DB: `postgres://agentboard:agentboard@localhost:5433/agentboard` via `docker compose up -d db`.
- `vitest.config.ts` sets `fileParallelism: false` + `testTimeout: 30000` — without it, parallel test files hit the same Postgres DB and cause FK violations.
- **Never call `reply.send()` inside a `withTransaction` callback.** In Fastify inject mode (integration tests), inject resolves when `reply.send()` fires — before `COMMIT` — so the next query reads pre-commit state. Collect the payload inside the tx, send it after `withTransaction` returns.
- **SSE + inject:** the SSE handler awaits `req.raw.on('close')`, which never fires in inject mode. Detect via `!req.raw.socket` and `reply.raw.end()` immediately so the inject promise resolves.

## Core gotchas

- `pg.Pool` vs `pg.PoolClient` discriminator: use `'totalCount' in db` (NOT `'connect' in db` — both have `connect`, only `Pool` has `totalCount`).
- `normalizeAtlassianBaseUrl(raw)` (in `adapter-jira/src/client.ts` + `adapter-confluence/src/client.ts`): for `*.atlassian.net` reduces any pasted URL to `new URL(x).origin` (drops `/wiki/`, `/jira/`). Call it at **every** `credentials.baseUrl` consumption point, not just `parseCredentials`. Non-Atlassian hosts only get trailing slashes stripped.

## Adding HTTP admin routes

1. Create `packages/server/src/http/routes/project<Name>.ts` with `registerProject<Name>Routes` — mirror `projectMemory.ts`.
2. Add permission keys to the `ALLOWED` record in `http/auth.ts` (e.g. `'projects:outbox:list': ['admin']`).
3. Import + call `registerProject<Name>Routes` inside `registerProjectRoutes` in `routes/projects.ts`.
4. Export new core fns from `core/src/index.ts`.
- Actor is `getAuth(req).name` — there is no `getActor` helper.

## CLI contract

- The CLI (decision #7) is the designed contract for external integrations — not raw `curl`. Reads `AGENTBOARD_URL`/`AGENTBOARD_TOKEN`; semantic exit codes in `packages/cli/src/exitCode.ts` (exit 5 = `invalid_transition` → tolerate in CI re-runs: `... || [ $? -eq 5 ]`).

remember to commit with rich description after finish each task
