# Card: DM-013 — outbox-worker-runtime
# Status: @implemented
# The worker is standalone; HTTP startup is separate.
# Evidence:
# - packages/server/src/outboxWorker.ts:1-90
# - packages/server/src/outboxWorker.test.ts:7-40
# - packages/server/src/productResetOutbox.ts:36-37,259-349
# - packages/server/src/main.ts:1-31
# - packages/server/src/app.ts:46-100
# - packages/core/src/product-reset/infra/pg/outboxJobs.ts:131-369

@implemented @phase_2
Feature: DM-013 Product Reset outbox worker runtime
  Background:
    Given Product Reset external effects are processed by a standalone outbox worker
    And the HTTP server composes routes but does not start that worker

  Rule: Worker startup and polling are explicit
    @implemented
    Scenario: The worker parses its interval and defaults to thirty seconds
      Given AGENTBOARD_OUTBOX_POLL_MS is absent or a positive integer
      When runOutboxWorkerFromEnv starts
      Then it uses 30000 milliseconds by default or the configured positive interval
      And invalid, zero, or negative values fail before the worker starts

    @implemented
    Scenario: Importing the worker module does not start it
      Given outboxWorker is imported as a module
      When its module URL is not the direct argv entrypoint
      Then no pool, timer, or processing loop is started
      And direct execution is detected by the resolved module URL

    @gap
    Scenario: The HTTP server does not start Product Reset outbox processing
      Given server/main.ts builds and listens for Fastify HTTP traffic
      When the server starts
      Then it creates the HTTP pool and routes
      But it does not invoke startStandaloneOutboxWorker
      And the standalone worker must be deployed as a separate process

  Rule: Polling is single-flight and claims effects sequentially
    @implemented
    Scenario: A worker runs immediately and prevents overlapping processing
      Given startStandaloneOutboxWorker uses its default runImmediately behavior
      When the timer fires while a previous process call is still running
      Then the first call runs immediately
      And the overlapping call returns without invoking the processor a second time
      And the running flag is cleared after success or failure

    @implemented
    Scenario: Product Reset claims recognized kinds and jobs in order
      Given due jira_workspace_link and jira_issue_update rows exist
      When processDueProductResetOutboxJobs runs
      Then it claims workspace links before issue updates
      And it processes each claimed job sequentially with its lease fence

    @gap
    Scenario: An unknown outbox kind is not consumed by this worker
      Given a durable outbox row has a kind other than jira_workspace_link or jira_issue_update
      When the Product Reset worker runs
      Then it makes no claim for that kind
      And the row is not acknowledged by this worker

  Rule: Stop releases owned resources but does not await an in-flight processor
    @gap
    Scenario: Stop can end the owned pool while a processing promise is still active
      Given the standalone worker owns its pool and process(pool) has not resolved
      When stop is called
      Then it clears the polling timer and ends the owned pool
      But it does not await the in-flight process promise
      And a later lease expiry is the current recovery boundary
