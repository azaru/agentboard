# Runtime and provider coverage

This is the source-first inventory for the customer-hosted runner, adapter
packages, and server operational surfaces reviewed for the Product Reset
runtime. It maps each runtime export or command to an exact Feature and
Scenario. `@boundary_simulated` means the provider/process boundary is mocked
by the cited unit test; it is not a claim that an external service was called.
`@gap @future` records current behavior or an intended hardening outcome that
is deliberately not presented as implemented.

The catalog and all current cards are integrated in the same source-to-Gherkin
inventory. RT-008/009/010, GAP-008/009, CP-007/008, and DM-010/013 are included here
where their exact scenarios cover adjacent server, runner, or adapter
operations.

## Runner public barrel

Source barrel: `packages/runner/src/product-reset/index.ts`.

| Export | Exact card and Scenario | Status and evidence |
| --- | --- | --- |
| `DEFAULT_PRODUCT_RESET_CAPABILITIES` | RT-001 — `A valid runner configuration receives canonical defaults` | `@implemented @boundary_simulated`; `packages/runner/src/product-reset/config.ts:41-56`, `packages/runner/src/product-reset/config.test.ts:23-30` |
| `loadProductResetPairingConfig`, `loadProductResetRunnerConfig` | RT-008 — `YAML parse, file, unknown-key, and default handling is observable` | `@implemented @boundary_simulated`; `packages/runner/src/product-reset/config.ts:89-95`, `packages/runner/src/product-reset/config.test.ts:23-60` |
| `parseProductResetPairingConfig`, `parseProductResetRunnerConfig` | RT-001 — `A valid runner configuration receives canonical defaults`; `Unsafe configuration is rejected before polling`; `Positive timing, argv, and token length validation is currently permissive`; RT-008 — `A config token takes precedence over AGENTBOARD_TOKEN`; `AGENTBOARD_TOKEN is the fallback when config omits the token`; `Token-file settings are not a supported precedence source`; GAP-009 — `Runner positive-number and token parsing is more permissive than contract limits`; `Runner configuration applies strict numeric, token, and argument normalization` | `@implemented` for known-key and boundary checks, with observed permissive values mapped to GAP-009; `packages/runner/src/product-reset/config.ts:97-165,168-277`, `packages/contracts/src/product-reset/runner.ts:29-30,76-79` |
| `verifyRepositoryMapping`, `verifyRepositoryMappings` | RT-002 — `A multi-repository claim is verified read-only`; `A missing, duplicate, or unconfigured mapping fails before execution`; `A Git command times out, exceeds output, or exits non-zero`; `The current verifier checks that a Git root exists but not that it equals localPath` | `@implemented @boundary_simulated`; current root/origin behavior in `packages/runner/src/product-reset/git.ts:11-44,64-83`; future canonicalization is also recorded in GAP-005 — `A result uses an alternate spelling, symlink, encoding, or case variant of a local path` |
| `remoteMatchesRepository` | RT-002 — `Supported GitHub remote forms match case-insensitively`; `A non-GitHub or different repository remote is rejected` | `@implemented @boundary_simulated`; `packages/runner/src/product-reset/git.ts:46-61`, `packages/runner/src/product-reset/git.test.ts:29-36` |
| `exchangeProductResetRunnerPairing` | RT-001 — `An administrator creates and a customer runner exchanges a pairing`; `Re-pairing the same runner key rotates its worker key`; RT-008 — `A positional pairing code exchanges successfully` | `@implemented @boundary_simulated`; `packages/runner/src/product-reset/pairing.ts:33-53`, `packages/runner/src/product-reset/pairing.test.ts:11-105` |
| `spawnArgv` | RT-003 — `A valid agent receives claim context through stdin`; `Timeout, cancellation, non-zero exit, or output overflow terminates the process safely`; `stderr is truncated and an already-aborted signal does not spawn a child`; `Process-group termination has a direct-child fallback` | `@implemented @boundary_simulated`; `packages/runner/src/product-reset/process.ts:26-134`, `packages/runner/src/product-reset/process.test.ts:13-49` |
| `runProductResetOnce` | RT-003 — `A long-running child completes with its latest lease`; `A heartbeat loses its fence while the child is running`; `Shutdown while the runner still owns the lease is retryable`; `Collaborative and execution results are accepted for their matching primitive`; `Invalid JSON, a local path, or a cross-primitive result is rejected` | `@implemented @boundary_simulated`; `packages/runner/src/product-reset/runner.ts:49-245`, `packages/runner/src/product-reset/runner.test.ts:44-215` |
| `pairProductResetRunner` | RT-008 — `A positional pairing code exchanges successfully`; `The pairing code falls back to AGENTBOARD_PAIRING_CODE`; `Pairing without a positional or environment code fails before exchange` | `@implemented @boundary_simulated`; `packages/runner/src/product-reset/entrypoint.ts:37-50`, CLI `packages/runner/bin/agentboard-product-reset-runner.js:7-13` |
| `runProductResetRunner` | RT-008 — `Runtime mode falls back to runner-product-reset.yaml`; `A transient polling error is swallowed before the next fixed delay`; `SIGINT or SIGTERM aborts the polling loop`; `Normal polling currently leaves an abort listener on each completed delay`; `Runner transport hangs without an API-client deadline` | Current fixed-delay behavior is `@implemented @boundary_simulated`; listener/timeout scenarios are `@gap @future`; `packages/runner/src/product-reset/entrypoint.ts:12-34,53-60`, `packages/api-client/src/http.ts:27-75` |
| CLI `agentboard-product-reset-runner` | RT-008 — `A positional pairing code exchanges successfully`; `The pairing code falls back to AGENTBOARD_PAIRING_CODE`; `Pairing config or exchange failure is reduced to the CLI failure boundary`; `Runtime mode falls back to runner-product-reset.yaml`; `A config token takes precedence over AGENTBOARD_TOKEN` | `@implemented @boundary_simulated`; `packages/runner/bin/agentboard-product-reset-runner.js:4-21` shows the intentional one-time JSON token stdout boundary |
| Runner type-only exports (`ProductResetRunnerConfig`, `ProductResetPairingConfig`, `VerifiedRepositoryMapping`, API/input/result types) | The operation Scenario for each corresponding function above | Type-only contracts have no independent runtime branch; schemas and consumers are covered by RT-001…RT-003 |

## Adapter-kit exports

Source: `packages/adapter-kit/src/index.ts`.

| Export | Exact card and Scenario | Status and evidence |
| --- | --- | --- |
| `ValidationError` | RT-009 — `ValidationError and ConflictError preserve their adapter-local names`; RT-004/RT-005/RT-006 provider validation Scenarios | `@implemented @boundary_simulated`; `packages/adapter-kit/src/index.ts:1-6`, `packages/adapter-kit/src/index.test.ts:9-32` |
| `ConflictError` | RT-009 — `ValidationError and ConflictError preserve their adapter-local names`; RT-004 — `A drifted patch would overwrite a changed Jira issue` | `@implemented @boundary_simulated`; `packages/adapter-kit/src/index.ts:8-13`, Jira revision conflict evidence `packages/adapter-jira/src/productReset.ts:162-180` |
| `credentialString` | RT-009 — `A usable credential string is normalized`; `Missing, blank, or non-string credentials are unavailable` | `@implemented @boundary_simulated`; `packages/adapter-kit/src/index.ts:15-21`, `packages/adapter-kit/src/index.test.ts:9-13` |
| `normalizeAtlassianBaseUrl` | RT-009 — `An Atlassian cloud URL is reduced to its origin`; `A self-hosted Atlassian URL retains its path and trims trailing slashes`; `Edge URL input is normalized permissively rather than rejected by the helper` | `@implemented` with `@boundary_simulated` edge seam; `packages/adapter-kit/src/index.ts:23-34`, `packages/adapter-kit/src/index.test.ts:15-22` |
| `basicAuthHeader` | RT-009 — `Basic authentication headers use the supplied username and secret` | `@implemented @boundary_simulated`; `packages/adapter-kit/src/index.ts:36-38`, `packages/adapter-kit/src/index.test.ts:25-31` |
| `basicJsonHeaders` | RT-009 — `Basic authentication headers use the supplied username and secret`; `Extra headers can override the shared Authorization and Accept defaults` | Default behavior `@implemented`; override is observed `@boundary_simulated`; `packages/adapter-kit/src/index.ts:40-49` |

## Jira adapter and publication boundary

Public barrel: `packages/adapter-jira/src/index.ts`.

| Export or operational surface | Exact card and Scenario | Status and evidence |
| --- | --- | --- |
| `readJiraIssueSnapshot` | RT-004 — `A valid Jira issue is read through the adapter`; `Jira locator/site drift, malformed JSON, incomplete fields, or missing credentials is observed safely` | `@implemented @boundary_simulated`; `packages/adapter-jira/src/productReset.ts:96-108,395-470`, tests `packages/adapter-jira/src/productReset.test.ts:47-301` |
| `upsertJiraWorkspaceLink` | RT-004 — `A workspace link is upserted idempotently`; `Link credentials, site, URL, or provider response is invalid` | `@implemented @boundary_simulated`; `packages/adapter-jira/src/productReset.ts:116-153`; safe-host/TOCTOU hardening remains GAP-005 — `A workspace URL contains credentials, query, fragment, or an unsafe host` |
| `applyJiraIssuePatch` | RT-004 — `An allowed patch is applied and reread`; `A drifted patch is already applied`; `A drifted patch would overwrite a changed Jira issue`; `An empty customFields object reaches the Jira patch adapter` | Normal patch/replay/conflict `@implemented`; nested empty object is an observed `@gap` seam, not an implemented no-op guarantee; `packages/adapter-jira/src/productReset.ts:162-209,496-525`, `packages/contracts/src/product-reset/jira.ts:110-122` |
| `computeJiraIssueSnapshotHash` | RT-004 — `A valid Jira issue is read through the adapter` | `@implemented @boundary_simulated`; `packages/adapter-jira/src/productReset.ts:211-225`, `packages/adapter-jira/src/productReset.test.ts:47-301` |
| `jiraWorkspaceRemoteLinkGlobalId` | RT-004 — `A workspace link is upserted idempotently` | `@implemented @boundary_simulated`; `packages/adapter-jira/src/productReset.ts:229-237` |
| `JiraProviderError`, `JiraIssueRevisionConflictError`, `JiraProviderAction` | RT-004 — `Jira provider and result failures are normalized without response bodies`; `Provider outage, non-retryable conflict, missing credentials, or stale fence is handled` | `@implemented @boundary_simulated`; `packages/adapter-jira/src/productReset.ts:63-88`, `packages/server/src/productResetOutbox.ts:163-179` |
| `ProductResetOutboxDependencies`, `processDueProductResetOutboxJobs` | RT-004 — `A Jira update is applied before the outbox acknowledgement`; `Provider outage, non-retryable conflict, missing credentials, or stale fence is handled`; DM-006 — `A lost acknowledgement is recovered exactly once`; `Outbox error messages are redacted` | `@implemented @boundary_simulated`; `packages/server/src/productResetOutbox.ts:40-347`, `packages/server/src/productResetOutbox.test.ts:103-217`; bare-token limitation is explicitly observed in RT-004 |
| Jira type-only exports (`JiraCredentials`, locators, patch/link/read inputs/results) | Corresponding RT-004 read/link/patch Scenarios | Contract-only surface; `packages/contracts/src/product-reset/jira.ts:19-122` |

## Confluence adapter boundary

Public barrel: `packages/adapter-confluence/src/index.ts`. The client helper
exports are internal to the package barrel but are included because they are
observable provider composition code.

| Export or helper | Exact card and Scenario | Status and evidence |
| --- | --- | --- |
| `readConfluencePage` | RT-005 — `A selected page becomes canonical read-through context`; `Storage HTML and entities are converted to bounded text`; `View and export representations are fallback read formats`; `Atlas document JSON is flattened or rejected as invalid`; `Not found, forbidden, retryable, invalid, or network responses are classified` | `@implemented @boundary_simulated`; `packages/adapter-confluence/src/productReset.ts:63-186,273-337`, tests `packages/adapter-confluence/src/productReset.test.ts:20-193` |
| `readConfluencePages` | RT-005 — `Duplicate, excessive, or oversized selections are rejected`; `Trimmed duplicate page ids can currently bypass the raw duplicate check` | Normal count/size behavior `@implemented`; whitespace duplicate is an observed `@boundary_simulated` seam; `packages/adapter-confluence/src/productReset.ts:117-161` |
| `ConfluenceReadError`, `ConfluenceReadErrorKind`, read input/selection types | RT-005 — `Not found, forbidden, retryable, invalid, or network responses are classified`; `A response with another page id or invalid version is rejected` | `@implemented @boundary_simulated`; `packages/adapter-confluence/src/productReset.ts:33-61,166-186` |
| `parseConfluenceCredentials` | RT-009 — `Missing, blank, or non-string credentials are unavailable`; RT-005 — `A selected page becomes canonical read-through context` | `@implemented @boundary_simulated`; `packages/adapter-confluence/src/client.ts:30-47` |
| `confluenceFetch` and re-exported `normalizeAtlassianBaseUrl` | RT-009 — URL/auth/header Scenarios; RT-005 — `A page URL outside the configured site is rejected before HTTP` | `@implemented` helper path with observed absolute-URL/header override seams; `packages/adapter-confluence/src/client.ts:49-62`; the package barrel does not export `packages/adapter-confluence/src/client.ts` directly |

## GitHub adapter boundary

Public barrel: `packages/adapter-github-prs/src/index.ts`.

| Export or helper | Exact card and Scenario | Status and evidence |
| --- | --- | --- |
| `readGitHubRepositoryIdentity` | RT-006 — `A valid human locator becomes canonical repository identity`; `Provider casing is accepted but provider identity is authoritative`; `A tokenless public metadata read uses the canonical GitHub API`; `GitHub API base URL precedence is strict and Enterprise is outside this surface` | `@implemented @boundary_simulated`; `packages/adapter-github-prs/src/productReset.ts:44-80,93-155`, tests `packages/adapter-github-prs/src/productReset.test.ts:22-187` |
| `GitHubRepositoryError`, `GitHubRepositoryErrorKind`, read input type | RT-006 — `GitHub metadata status determines the provider outcome`; `A non-GitHub locator fails contract validation` | `@implemented @boundary_simulated`; HTTP statuses remain adapter-local, malformed payloads/identity mismatches use `ValidationError`, server composition maps consumer-facing conflict |
| Internal `gitHubHeaders` | RT-006 — `A valid human locator becomes canonical repository identity`; `A tokenless public metadata read uses the canonical GitHub API` | `@implemented @boundary_simulated`; `packages/adapter-github-prs/src/client.ts:1-8`; not exported by package barrel |
| Catalog, Enterprise, and PR absence | RT-006 `@gap @future` — `A consumer requires repository catalog or PR operations` | Intentional identity-only MVP boundary; no unexported capability is claimed |

## Server operational and composition surfaces

| Surface/export/command | Exact card and Scenario | Status and evidence |
| --- | --- | --- |
| `startStandaloneOutboxWorker`, `runOutboxWorkerFromEnv`, `parseOutboxPollMs`, `isDirectEntrypoint` | RT-008 — `The outbox worker parses its interval and runs an immediate non-overlapping processor`; `A caller-owned outbox pool is not closed by worker stop`; `Outbox stop currently does not await an active processor`; RT-010 — `The outbox command uses its environment interval and runs immediately`; `Invalid outbox interval fails on stderr before polling`; `An outbox processor failure is logged without escaping the polling loop`; `An outbox signal stops the timer, ends an owned pool, and exits zero`; `A caller-owned outbox pool remains open after stop`; `Outbox shutdown can return while an owned processor is still active`; GAP-008 — `The standalone outbox parser accepts parseInt prefixes`; `The standalone outbox interval rejects non-positive parsed values` | Current entrypoint behavior `@implemented @boundary_simulated`; permissive parse and shutdown drain are `@gap @future`; `packages/server/src/outboxWorker.ts:14-90`, tests `packages/server/src/outboxWorker.test.ts:7-40` |
| `buildServer`, health/route/static composition, workspace URL validation | CP-007 — `The public health probe returns readiness`, `A customer runner exchanges a pairing without Bearer auth`; CP-008 — `The server starts without a valid web build`; DM-009 — `Known transport errors use the canonical envelope` | `@implemented @boundary_simulated`; `packages/server/src/app.ts:30-100`, `packages/server/src/app.test.ts:13-85`; startup/error-handler details also map to GAP-008 operational scenarios |
| `err`, `mapError` | DM-009 — `Adapter and core errors use distinct internal taxonomies`; `Known transport errors use the canonical envelope` | `@implemented @boundary_simulated`; `packages/server/src/http/errors.ts:8-16` |
| `packages/server/src/main.ts` server startup, `PORT`, `AGENTBOARD_PUBLIC_URL`, pool/listen/signal shutdown | RT-010 — `The server applies the current PORT default and permissive parseInt behavior`; `A listening server reports its port on stdout`; `A server listen failure is written to stderr and exits one`; `SIGINT or SIGTERM closes the HTTP server and pool before exit`; `Missing public URL still allocates the pool before failing startup`; GAP-008 — `Server resource creation precedes public URL validation`; `Shutdown stops claims and drains or safely fences in-flight work` | Current output, exit, and signal behavior `@implemented @boundary_simulated`; startup ordering and shutdown hardening remain `@gap @future`; source `packages/server/src/main.ts:4-30`, app tests `packages/server/src/app.test.ts:56-85` |
| `packages/core/src/migrate.ts` direct entrypoint and `db:migrate*` scripts | RT-010 — `A migration without DATABASE_URL fails on stderr before opening a pool`; `Applied or already-current migrations report stdout and close the pool`; `A failed SQL migration rolls back and reports stderr with exit one`; DM-011 — `Migration files are discovered beside the module and applied in filename order`; `Each new migration is transactional and already-applied files are skipped`; `The migration entrypoint requires a database URL` | `@implemented @boundary_simulated`; source `packages/core/src/migrate.ts:6-85`, package scripts `package.json:24-25`, migration tests `packages/core/src/migrations.test.ts:1-58` |
| `packages/server/src/create-key.ts` operator token bootstrap and argument parser | RT-010 — `create-key prints only the one-time plaintext token after a successful operation`; `create-key rejects invalid arguments on stderr before pool creation`; DM-010 — `Required CLI arguments are enforced before pool creation`; `Unknown CLI flags are ignored and the last recognized value wins`; `Capabilities CSV is trimmed and forwarded with role and project`; `The CLI closes its pool and prints only the one-time plaintext token` | Core behavior `@implemented`; CLI parsing/printing is `@operator_only @boundary_simulated`; source `packages/server/src/create-key.ts:1-44`, package scripts `package.json:29-30`; not silently classified as dev-only |
| `registerStaticUi` | CP-008 — `The UI root redirects to its canonical slash URL`; `An extensionless deep link returns the SPA entry point`; `Encoded traversal is rejected before file serving`; `The server starts without a valid web build` | `@implemented @boundary_simulated`; source `packages/server/src/http/static.ts:1-134`, tests `packages/server/src/http/static.test.ts:38-106` |
| `scripts/dev-server.mjs` | No product Feature; development-only process supervisor with tests `scripts/dev-server.test.mjs:8-87` | `@dev_only`; sequential build/watch, detached process groups, graceful/forced signal handling are intentionally excluded from product runtime coverage |

## Cross-cutting finding map

| Finding | Exact card/Scenario carrying it | Resolution status |
| --- | --- | --- |
| Jira site validation wording | RT-004 — `Jira locator/site drift, malformed JSON, incomplete fields, or missing credentials is observed safely` | Corrected: configured credential base is checked before HTTP, while payload project/key/id fields are compared without treating site as a provider-returned field |
| Jira custom-field value domain | RT-004 — `An allowed patch is applied and reread` | Corrected from numeric-only to arbitrary JSON values under `customfield_N` |
| Nested empty custom-field no-op | RT-004 `@gap` — `An empty customFields object reaches the Jira patch adapter` | Explicit observed implementation seam; not presented as safe no-op behavior |
| Bare `token=` outbox redaction | RT-004 — `Bare token redaction is not covered by the current outbox sanitizer`; DM-006 — `Outbox error messages are redacted` | Limitation explicitly recorded; DM-006’s broad promise requires sanitizer/test correction by its owner |
| Provider vs HTTP taxonomy and non-GitHub HTTP 400 | RT-004 taxonomy Scenario; RT-005 classification Scenario; RT-006 — `A non-GitHub locator fails contract validation` and `GitHub metadata status determines the provider outcome`; DM-009 error Scenarios | Correct and consistent: adapter classes are internal; route 400 is contract validation; server maps provider failures to consumer conflict |
| Approval provenance, Execution verification/read model | RT-003 — `A completed delivery needs repository/provider verification`; GAP-004 — `Verification fails or the provider cannot be reached`; `An unlinked Jira locator can currently start Execution` | Correctly marked gap/future, not implemented |
| Public retry/reject/cancel vs internal outbox retry | RT-004/DM-006 durable effect Scenarios; GAP-002 — `Core reopens a failed publication with the original ownership` | Correctly distinguishes internal retry from absent public operation; the gap Rule records that no public retry operation is exposed |
| Structured privacy vs free-form text | RT-007 — `A valid claim executes with local context`; `External secrets are not currently allowlisted`; GAP-005 path/env Scenarios | Correct: structured payload boundary is implemented; free-form sanitization and allowlisting are not claimed |
| Runner config parity | RT-001 `@gap` — `Positive timing, argv, and token length validation is currently permissive`; GAP-009 — `Runner positive-number and token parsing is more permissive than contract limits`; `Runner configuration applies strict numeric, token, and argument normalization` | Current positiveNumber fractions/unbounded values, untrimmed args, and missing token max are observed; parity is future behavior |
| Integration config privacy | RT-007 `@gap` — `Encrypted credential columns are hidden but arbitrary integration config is returned`; GAP-009 — `An arbitrary integration config value is returned intact`; `Provider-specific integration config is projected without secret-bearing values` | Encrypted credential columns are omitted, but free-form `config` is returned unchanged; config scrubbing is future behavior |

## Validation record

- The source inventory covers all runtime exports from the runner barrel and
  the public adapter barrels, plus internal provider clients, CLI binaries,
  outbox entrypoint, server composition, static delivery, `packages/server/src/main.ts`, and
  `packages/server/src/create-key.ts`.
- RT-008 and RT-009 have catalog rows and are checked by the same link/evidence
  validation as the other cards.
- RT-010 is the exact process-I/O owner for the server, migration, outbox, and
  create-key entrypoints; the environment and tooling denominator is listed in
  `entrypoints-and-environment.md`.
- Dev-server behavior is explicitly excluded with test evidence rather than
  silently omitted.
