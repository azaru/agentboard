# Card: RT-010 — operational-entrypoints

# Status: @implemented
# This card records the observable process boundaries for the HTTP server,
# migration CLI, standalone Jira outbox worker, and operator key bootstrap.
# Direct process behavior is source-backed; injected pools/processors are
# boundary simulations. Hardening targets remain explicitly tagged as gaps.

# Actor/capability
# server operator, database operator, outbox operator, and API-key operator
# start or stop a Product Reset process without exposing customer/provider
# secrets in operational output.

# Evidence:
# - package.json:13-30
# - packages/server/src/main.ts:1-31
# - packages/core/src/migrate.ts:6-85
# - packages/server/src/outboxWorker.ts:14-90
# - packages/server/src/create-key.ts:1-44
# - packages/server/src/app.test.ts:56-85
# - packages/server/src/outboxWorker.test.ts:7-40
# - packages/core/src/migrations.test.ts:1-58
# - packages/server/src/productResetWalkingSkeleton.integration.test.ts:100-105
# - .agents/gherkin/gaps/GAP-008-runtime-operability.feature:19-83

@implemented @boundary_simulated @mvp
Feature: RT-010 Operational server, migration, outbox, and operator entrypoints

  Background:
    Given the customer or database operator starts a compiled Product Reset entrypoint from its package script
    And process output is an operational boundary rather than a Product Reset data contract

  Rule: The HTTP server exposes current port, startup, and signal behavior
    @boundary_simulated
    Scenario: The server applies the current PORT default and permissive parseInt behavior
      Given PORT is absent, `1000junk`, or a non-numeric value
      When `server/main.ts` computes the Fastify listen port
      Then an absent PORT becomes 4000, a numeric prefix becomes 1000, and a non-numeric value becomes NaN
      And the current entrypoint performs no strict integer, range, or fail-fast PORT validation
      And this observation does not claim a strict PORT configuration contract

    @boundary_simulated
    Scenario: A listening server reports its port on stdout
      Given AGENTBOARD_PUBLIC_URL is configured and Fastify listens successfully
      When the server entrypoint completes startup
      Then stdout contains `agentboard server listening on port <port>`
      And the server binds host `0.0.0.0`

    @boundary_simulated
    Scenario: A server listen failure is written to stderr and exits one
      Given pool creation and public URL validation succeeded but Fastify listen rejects
      When the server entrypoint handles the startup error
      Then stderr receives the error object
      And the process exits with status 1

    @boundary_simulated
    Scenario: SIGINT or SIGTERM closes the HTTP server and pool before exit
      Given the server is listening with a Fastify instance and an owned pool
      When SIGINT or SIGTERM invokes the one-shot shutdown handler
      Then Fastify is closed, the pool is ended, and the process exits with status 0

    @gap @future @boundary_simulated
    Scenario: Missing public URL still allocates the pool before failing startup
      Given AGENTBOARD_PUBLIC_URL is absent
      When `server/main.ts` starts
      Then it creates the pool before throwing the public URL configuration error
      And it fails before Fastify listens
      And a single fail-fast configuration phase remains documented in GAP-008

  Rule: The migration CLI reports database and migration outcomes at its process boundary
    @boundary_simulated
    Scenario: A migration without DATABASE_URL fails on stderr before opening a pool
      Given neither a migrate argument nor DATABASE_URL is configured
      When the direct `migrate.js` entrypoint runs
      Then stderr contains the `Migration failed:` prefix and the missing DATABASE_URL error
      And the process exits with status 1
      And no PostgreSQL pool is opened

    @boundary_simulated
    Scenario: Applied or already-current migrations report stdout and close the pool
      Given DATABASE_URL points to a usable database
      When the migration entrypoint applies one or no new SQL files
      Then stdout contains `Applied: <filename>` for each new file or `No new migrations to apply.` when none are pending
      And the process exits with status 0
      And the migration client and pool are released in the finally path

    @boundary_simulated
    Scenario: A failed SQL migration rolls back and reports stderr with exit one
      Given DATABASE_URL points to a database and a new migration fails
      When the migration entrypoint executes the file
      Then it rolls back the migration transaction and ledger write
      And stderr contains `Migration failed:` with the caught error
      And the process exits with status 1 after releasing the client and pool

  Rule: The standalone outbox entrypoint owns current polling, logging, and pool lifecycle
    @boundary_simulated
    Scenario: The outbox command uses its environment interval and runs immediately
      Given AGENTBOARD_OUTBOX_POLL_MS is absent, blank, or a positive parsed value
      When `outboxWorker.js` starts `runOutboxWorkerFromEnv`
      Then blank or absent input uses 30000ms and a positive value uses that interval
      And the worker starts one immediate processing attempt before interval ticks
      And stdout contains `agentboard outbox worker polling every <pollMs>ms`

    @boundary_simulated
    Scenario: Invalid outbox interval fails on stderr before polling
      Given AGENTBOARD_OUTBOX_POLL_MS is non-numeric, zero, or negative after parseInt
      When the direct outbox entrypoint parses its environment
      Then it does not start a worker or pool
      And stderr receives the thrown configuration error
      And the process exits with status 1

    @boundary_simulated
    Scenario: An outbox processor failure is logged without escaping the polling loop
      Given a started worker processor rejects during an iteration
      When `startStandaloneOutboxWorker` handles the rejection
      Then it calls the configured logger with `product-reset outbox worker failed`
      And the direct console boundary writes that failure to stderr without terminating the worker
      And the running guard is cleared for a later attempt

    @boundary_simulated
    Scenario: An outbox signal stops the timer, ends an owned pool, and exits zero
      Given the direct outbox worker owns its pool and has installed SIGINT or SIGTERM
      When the signal invokes shutdown
      Then the polling timer is cleared and the owned pool is ended
      And the process exits with status 0

    @boundary_simulated
    Scenario: A caller-owned outbox pool remains open after stop
      Given `startStandaloneOutboxWorker` receives an existing pool
      When the operator stops the worker
      Then its interval is cleared
      And the worker does not call `end` on the caller-owned pool

    @gap @future @boundary_simulated
    Scenario: Outbox shutdown can return while an owned processor is still active
      Given a processor promise is unresolved when SIGINT or SIGTERM invokes stop
      When the standalone worker clears its interval and ends its owned pool
      Then the current stop does not await the active processor before returning
      And drain, lease preservation, and recoverable shutdown remain GAP-008 hardening

  Rule: Operator bootstrap commands keep one-time secrets at their intended output boundary
    @boundary_simulated
    Scenario: create-key prints only the one-time plaintext token after a successful operation
      Given create-key receives valid name, role, optional project, and capabilities arguments
      When the CLI creates the API key and reaches its finally block
      Then stdout contains the raw token only
      And it closes the pool before successful process completion
      And it does not print the token hash or a JSON envelope

    @boundary_simulated
    Scenario: create-key rejects invalid arguments on stderr before pool creation
      Given create-key omits a required name or role or supplies an unsupported role
      When the CLI parses its arguments
      Then stderr contains the usage or role validation message
      And the process exits with status 1 without creating a pool
