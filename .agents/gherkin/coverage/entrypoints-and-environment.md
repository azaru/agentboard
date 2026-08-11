# Entrypoints and environment coverage

This is the source-first denominator for operational commands, process
entrypoints, package barrels, environment names, and declarative local/CI
infrastructure reviewed on 2026-08-11. Product entrypoints map to an exact
card and Scenario. Build, test, local-database, architecture-rendering, and
CI orchestration are explicitly excluded from Product Reset runtime behavior;
their underlying application behavior remains mapped where applicable.

## Denominators

| Surface | Count | Scope |
| --- | ---: | --- |
| Root `package.json` scripts | 17 | 10 build/test/local-DB tools, 2 migration commands, dev supervisor, server, outbox, and two key commands |
| Package `package.json` scripts | 7 | api-client 2, contracts 2, web 3 |
| Source barrels | 10 | adapter-confluence, adapter-github-prs, adapter-jira, adapter-kit, api-client, contracts, core, core/infra, runner, runner/product-reset |
| Package `main` entries | 8 | adapter-confluence, adapter-github-prs, adapter-jira, adapter-kit, api-client, contracts, core, runner |
| Package subpath export entries | 6 | adapter-kit `.`, contracts `.`, core `.`/`./infra`, runner `.`/`./product-reset` |
| Application environment names consumed by source | 18 | Includes the three bootstrap names deleted from child environments; test-only provider names are called out below |
| Direct JS/TS operational entrypoints | 7 | runner bin, server main, outbox, create-key, migrate, dev-server, architecture renderer |

The 18 source-consumed names are: `AGENTBOARD_ALLOW_NON_TEST_DATABASE`,
`AGENTBOARD_CREDENTIALS_KEY`, `AGENTBOARD_DEV_TOKEN`,
`AGENTBOARD_OUTBOX_POLL_MS`, `AGENTBOARD_PAIRING_CODE`,
`AGENTBOARD_PUBLIC_URL`, `AGENTBOARD_RUNNER_TOKEN`, `AGENTBOARD_TOKEN`,
`DATABASE_URL`, `GITHUB_REPOSITORY`, `GITHUB_TOKEN`, `JIRA_API_TOKEN`,
`JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_ISSUE_ID`, `JIRA_ISSUE_KEY`,
`JIRA_PROJECT_KEY`, and `PORT`. `AGENTBOARD_RUNNER_TOKEN` is consumed by
the child-environment deletion boundary rather than read as a parent setting.
`AGENTBOARD_TOKEN_FILE` is not consumed by source and is covered as an
unsupported precedence input in RT-008.

## Root package scripts

| Script | Command/source | Card and exact Scenario | Status |
| --- | --- | --- | --- |
| `build` | `tsc -b`; `package.json:14` | No Product Reset Scenario; compiler tooling is excluded | `@dev_only @excluded` |
| `build:web` | web build; `package.json:15` | No Product Reset Scenario; bundle tooling is excluded | `@dev_only @excluded` |
| `build:watch` | TypeScript watch; `package.json:16` | No Product Reset Scenario; watch tooling is excluded | `@dev_only @excluded` |
| `typecheck` | TypeScript check; `package.json:17` | No Product Reset Scenario; compiler tooling is excluded | `@dev_only @excluded` |
| `check` | typecheck plus unit Vitest; `package.json:18` | No Product Reset Scenario; validation orchestration is excluded | `@dev_only @excluded` |
| `test` | build plus all Vitest; `package.json:19` | No Product Reset Scenario; test orchestration is excluded | `@test_infra @excluded` |
| `test:unit` | unit Vitest excluding integration; `package.json:20` | No Product Reset Scenario; test orchestration is excluded | `@test_infra @excluded` |
| `test:integration` | eight selected integration suites; `package.json:21` | Underlying DB/provider behaviors map to DM-011 and RT-004/006; suite selection itself is excluded | `@test_infra @excluded` |
| `db:up` | `docker compose up -d db`; `package.json:22` | Docker local database lifecycle is excluded; schema behavior maps to DM-011 | `@dev_only @excluded` |
| `db:down` | `docker compose down`; `package.json:23` | Docker local database lifecycle is excluded; no Product Reset process is started | `@dev_only @excluded` |
| `db:migrate` | `node packages/core/dist/migrate.js`; `package.json:24` | RT-010 — `A migration without DATABASE_URL fails on stderr before opening a pool`; `Applied or already-current migrations report stdout and close the pool`; `A failed SQL migration rolls back and reports stderr with exit one`; DM-011 migration Scenarios | `@implemented @boundary_simulated` |
| `db:migrate:dev` | `node --env-file=.env packages/core/dist/migrate.js`; `package.json:25` | Same RT-010/DM-011 Scenarios; `--env-file=.env` is only a local wrapper | `@implemented @boundary_simulated` |
| `start:dev` | `node --env-file=.env scripts/dev-server.mjs`; `package.json:26` | `scripts/dev-server.mjs` is explicitly excluded below; its child server is the `server` entrypoint | `@dev_only @excluded` |
| `server` | `node packages/server/dist/main.js`; `package.json:27` | RT-010 — `The server applies the current PORT default and permissive parseInt behavior`; `A listening server reports its port on stdout`; `A server listen failure is written to stderr and exits one`; `SIGINT or SIGTERM closes the HTTP server and pool before exit` | `@implemented @boundary_simulated` |
| `outbox-worker` | `node packages/server/dist/outboxWorker.js`; `package.json:28` | RT-010 — `The outbox command uses its environment interval and runs immediately`; `Invalid outbox interval fails on stderr before polling`; `An outbox processor failure is logged without escaping the polling loop`; `An outbox signal stops the timer, ends an owned pool, and exits zero` | `@implemented @boundary_simulated` |
| `create-key` | `node packages/server/dist/create-key.js`; `package.json:29` | RT-010 — `create-key prints only the one-time plaintext token after a successful operation`; `create-key rejects invalid arguments on stderr before pool creation`; DM-010 create-key Scenarios | `@operator_only @boundary_simulated` |
| `create-key:dev` | `node --env-file=.env packages/server/dist/create-key.js`; `package.json:30` | Same RT-010/DM-010 Scenarios; `--env-file=.env` is only a local wrapper | `@operator_only @boundary_simulated` |

## Package scripts

| Package script | Source | Status and reason |
| --- | --- | --- |
| `@agentboard/api-client build` | `packages/api-client/package.json:7-9` | `@dev_only @excluded`; library compilation, while public methods are mapped in `http-and-ui.md` |
| `@agentboard/api-client test` | `packages/api-client/package.json:7-10` | `@test_infra @excluded`; client behavior is mapped in CP-006/CP-007 |
| `@agentboard/contracts build` | `packages/contracts/package.json:13-15` | `@dev_only @excluded`; schema compilation, while schema behavior is mapped in DM-009 and provider cards |
| `@agentboard/contracts test` | `packages/contracts/package.json:13-16` | `@test_infra @excluded`; test runner orchestration is not product behavior |
| `@agentboard/web build` | `packages/web/package.json:6-8` | `@dev_only @excluded`; UI delivery behavior is mapped in CP-008 |
| `@agentboard/web test` | `packages/web/package.json:6-9` | `@test_infra @excluded`; UI behavior is mapped in CP-001…CP-006 |
| `@agentboard/web dev` | `packages/web/package.json:6-10` | `@dev_only @excluded`; Vite development server is not product runtime |

## Direct entrypoints and public barrels

| Entrypoint/barrel | Exact card and Scenario | Evidence/status |
| --- | --- | --- |
| `packages/runner/bin/agentboard-product-reset-runner.js` | RT-008 — `A positional pairing code exchanges successfully`; `The pairing code falls back to AGENTBOARD_PAIRING_CODE`; `Pairing config or exchange failure is reduced to the CLI failure boundary`; `Runtime mode falls back to runner-product-reset.yaml` | `packages/runner/bin/agentboard-product-reset-runner.js:4-21`; `@implemented @boundary_simulated` |
| `packages/server/src/main.ts` | RT-010 — `Missing public URL still allocates the pool before failing startup`; GAP-008 — `Server resource creation precedes public URL validation` | `packages/server/src/main.ts:4-30`; current behavior is implemented, fail-fast/shutdown hardening is tagged gap/future |
| `packages/core/src/migrate.ts` | RT-010 migration process-I/O Scenarios; DM-011 migration ordering/transaction/DB URL Scenarios | `packages/core/src/migrate.ts:6-85`; `@implemented @boundary_simulated` |
| `packages/server/src/outboxWorker.ts` | RT-010 outbox env/logging/signal/pool Scenarios; RT-008/GAP-008 interval and drain Scenarios | `packages/server/src/outboxWorker.ts:14-90`; `@implemented @boundary_simulated` plus tagged gaps |
| `packages/server/src/create-key.ts` | RT-010 operator-I/O Scenarios; DM-010 API-key and CLI Scenarios | `packages/server/src/create-key.ts:1-44`; `@operator_only @boundary_simulated` |
| `scripts/dev-server.mjs` | No Product Reset Feature | `scripts/dev-server.mjs:13-221`, tests `scripts/dev-server.test.mjs:8-87`; `@dev_only @excluded` because it only supervises build/watch/server child processes |
| `scripts/render-architecture.mjs` | No Product Reset Feature | `scripts/render-architecture.mjs:1-214`, invoked by the architecture gate; `@dev_only @excluded` because it validates/projects architecture JSON/HTML and is not an application entrypoint |

The ten source barrels are mapped as follows: adapter-confluence → RT-005;
adapter-github-prs → RT-006; adapter-jira → RT-004; adapter-kit → RT-009;
api-client → CP-006/CP-007; contracts → DM-009 and the owning domain/provider
Scenarios; core index → the core matrix; core/infra → DM-011/DM-012/DM-013;
runner index → RT-001…RT-003/RT-008; runner/product-reset → RT-001…RT-003.
Evidence is respectively in `packages/adapter-confluence/src/index.ts:1-9`,
`packages/adapter-github-prs/src/index.ts:1-6`,
`packages/adapter-jira/src/index.ts:1-17`,
`packages/adapter-kit/src/index.ts:1-50`,
`packages/api-client/src/index.ts:1-18`,
`packages/contracts/src/index.ts:1-25`,
`packages/core/src/index.ts:1-45`,
`packages/core/src/infra.ts:1-21`,
`packages/runner/src/index.ts:1`, and
`packages/runner/src/product-reset/index.ts:1-35`.

The eight package `main` entries are the three provider adapters, adapter-kit,
api-client, contracts, core, and runner (`packages/adapter-confluence/package.json:5-6`,
`packages/adapter-github-prs/package.json:5-6`,
`packages/adapter-jira/package.json:5-6`, `packages/adapter-kit/package.json:5-6`,
`packages/api-client/package.json:5-6`, `packages/contracts/package.json:5-6`,
`packages/core/package.json:5-6`, `packages/runner/package.json:5-6`). The
six subpath export entries are adapter-kit `.`, contracts `.`, core `.` and
`./infra`, and runner `.` and `./product-reset` (`packages/adapter-kit/package.json:7-11`,
`packages/contracts/package.json:7-11`, `packages/core/package.json:7-16`,
`packages/runner/package.json:7-16`). Their runtime operations are mapped by
the same exact cards above; type-only exports have no independent process
branch.

## Environment names

| Name | Source consumption | Exact card and Scenario | Status |
| --- | --- | --- | --- |
| `AGENTBOARD_ALLOW_NON_TEST_DATABASE` | `packages/core/src/integrationTestGuard.ts:1,26-29` | DM-011 — `The explicit test override permits a named non-test database` | `@implemented @test_infra` |
| `AGENTBOARD_CREDENTIALS_KEY` | `packages/core/src/credentials.ts:10-16` | RT-007 — `Missing or invalid credentials encryption keys fail before plaintext persistence`; `Corrupt ciphertext or invalid decrypted JSON is rejected` | `@implemented @boundary_simulated` |
| `AGENTBOARD_DEV_TOKEN` | `packages/core/src/auth.ts:56-84` | DM-010 — `The configured development token authenticates before a key is observed`; `A persisted key observation disables the development fallback for the module lifetime` | `@implemented` |
| `AGENTBOARD_OUTBOX_POLL_MS` | `packages/server/src/outboxWorker.ts:68-70` | RT-010 — `The outbox command uses its environment interval and runs immediately`; `Invalid outbox interval fails on stderr before polling`; DM-013 interval Scenarios | `@implemented @boundary_simulated` |
| `AGENTBOARD_PAIRING_CODE` | `packages/runner/bin/agentboard-product-reset-runner.js:7-11` | RT-008 — `The pairing code falls back to AGENTBOARD_PAIRING_CODE`; `Pairing without a positional or environment code fails before exchange` | `@implemented @boundary_simulated` |
| `AGENTBOARD_PUBLIC_URL` | `packages/server/src/main.ts:6-9` | RT-010 — `Missing public URL still allocates the pool before failing startup`; GAP-008 — `Server resource creation precedes public URL validation`; CP-007/app tests cover accepted/rejected HTTP(S) workspace bases | `@implemented` plus `@gap @future` ordering hardening |
| `AGENTBOARD_RUNNER_TOKEN` | `packages/runner/src/product-reset/process.ts:137-143` | RT-003 — `The current child environment removes only AgentBoard bootstrap variables`; RT-007 — `Known AgentBoard bootstrap secrets are removed before child spawn` | `@implemented @boundary_simulated` |
| `AGENTBOARD_TOKEN` | `packages/runner/src/product-reset/config.ts:185-195`, `packages/runner/src/product-reset/process.ts:137-143` | RT-008 — `A config token takes precedence over AGENTBOARD_TOKEN`; `AGENTBOARD_TOKEN is the fallback when config omits the token`; RT-003 child-environment removal | `@implemented @boundary_simulated` |
| `DATABASE_URL` | `packages/core/src/db.ts:3-7`, `packages/core/src/migrate.ts:8-12`, `packages/core/src/integrationTestGuard.ts:26-29` | RT-010 — `A migration without DATABASE_URL fails on stderr before opening a pool`; DM-011 migration and integration-test guard Scenarios | `@implemented @boundary_simulated` |
| `GITHUB_REPOSITORY` | `packages/adapter-github-prs/src/github-prs.integration.test.ts:4-15` | No product Feature; explicit integration-test exclusion: it configures the optional live repository identity test and skips when absent | `@test_only @excluded` |
| `GITHUB_TOKEN` | `packages/adapter-github-prs/src/github-prs.integration.test.ts:4-15` | No product Feature; explicit integration-test exclusion: it enables the optional live GitHub test and is not an application credential source | `@test_only @excluded` |
| `JIRA_API_TOKEN` | `packages/adapter-jira/src/jira.integration.test.ts:41-46` | No product Feature; explicit integration-test exclusion: optional live Jira read test only | `@test_only @excluded` |
| `JIRA_BASE_URL` | `packages/adapter-jira/src/jira.integration.test.ts:41-46` | No product Feature; explicit integration-test exclusion: optional live Jira read test only | `@test_only @excluded` |
| `JIRA_EMAIL` | `packages/adapter-jira/src/jira.integration.test.ts:41-46` | No product Feature; explicit integration-test exclusion: optional live Jira read test only | `@test_only @excluded` |
| `JIRA_ISSUE_ID` | `packages/adapter-jira/src/jira.integration.test.ts:48-58` | No product Feature; explicit integration-test exclusion: optional locator enrichment for the live Jira read test | `@test_only @excluded` |
| `JIRA_ISSUE_KEY` | `packages/adapter-jira/src/jira.integration.test.ts:41-46` | No product Feature; explicit integration-test exclusion: required live Jira issue selector | `@test_only @excluded` |
| `JIRA_PROJECT_KEY` | `packages/adapter-jira/src/jira.integration.test.ts:48-49` | No product Feature; explicit integration-test exclusion: optional live Jira project selector with issue-key fallback | `@test_only @excluded` |
| `PORT` | `packages/server/src/main.ts:4` | RT-010 — `The server applies the current PORT default and permissive parseInt behavior`; `A listening server reports its port on stdout` | `@implemented @boundary_simulated` |

`AGENTBOARD_TOKEN_FILE` is intentionally not an environment source. RT-008 —
`Token-file settings are not a supported precedence source` proves that a
token-file variable is ignored and parsing still requires YAML `token` or
`AGENTBOARD_TOKEN`; `packages/runner/src/product-reset/config.ts:58-78,185-195`
rejects a `tokenFile` YAML key and never reads a file.

## Docker and CI declarations

| Surface | Observable declaration | Status/reason |
| --- | --- | --- |
| `docker-compose.yml` | PostgreSQL 17 service, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, host port `5433:5432`, and `pg_isready` healthcheck (`docker-compose.yml:1-14`) | `@dev_only @test_infra @excluded`; local database orchestration is not an application process. SQL/migration behavior maps to DM-011 and RT-010. |
| `.github/workflows/ci.yml` build job | PR/main trigger, pnpm 10.12.4, Node version file, `pnpm check`, `pnpm build`, and `pnpm build:web` (`.github/workflows/ci.yml:1-39`) | `@ci_infra @excluded`; CI orchestration, not Product Reset runtime. |
| `.github/workflows/ci.yml` integration job | PostgreSQL 17 test service and `DATABASE_URL`, `AGENTBOARD_PUBLIC_URL`, `AGENTBOARD_CREDENTIALS_KEY` (`.github/workflows/ci.yml:40-89`) | `@ci_infra @excluded`; environment values exercise mapped DM-011/RT-007/RT-010 behavior but the workflow itself is not a product entrypoint. |

## Provider boundary cross-check

Provider field transformations remain owned by the runtime cards and are not
duplicated here: Jira read/ADF/labels/arbitrary JSON `customfield_N`, link
payload, patch/re-read/replay and provider taxonomy are RT-004; Confluence
storage/plaintext/view/export/Atlas conversion, bounds, and read-only behavior
are RT-005; GitHub canonical identity, tokenless headers, API-base precedence,
and adapter-vs-validation errors are RT-006; shared credentials, Atlassian
normalization, Basic headers, and override seams are RT-009. These rows are
linked in `runtime-and-providers.md` with source and test ranges.

## Completeness/exclusions record

All 24 package scripts, 18 source environment names, 10 source barrels, 8
`main` entries, 6 subpath export entries, seven direct entrypoints, Docker,
CI, and the eight live-provider test variables are enumerated above. The only
named tooling exclusions are `scripts/dev-server.mjs`,
`scripts/render-architecture.mjs`, build/test/package scripts, Docker, CI, and
the optional live-provider integration variables; each has an explicit reason
instead of being silently omitted. Product entrypoints have exact RT-010,
RT-008, DM-010, or DM-011 Scenarios, and future config/privacy parity is
referenced as GAP-009 rather than presented as implemented.
