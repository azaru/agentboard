# Card: GAP-008 — runtime-operability
# Status: @gap
# Evidence:
# - packages/server/src/outboxWorker.ts:14-20,27-90
# - packages/server/src/main.ts:1-31
# - packages/server/src/app.ts:30-100
# - packages/server/src/productResetOutbox.ts:232-349
# - packages/api-client/src/http.ts:27-75
# - packages/runner/src/product-reset/entrypoint.ts:12-35
# - packages/runner/src/product-reset/process.ts:89-143
# - packages/server/src/outboxWorker.test.ts:7-40

@gap @future @phase_2
Feature: GAP-008 Runtime operability and bounded external work
  Background:
    Given the HTTP server, standalone outbox worker, API client, and customer runner are separate runtime processes
    And leases and external provider effects must remain recoverable during operational failure

  Rule: Current environment parsing and startup validation are observable but not fully coordinated
    @implemented
    Scenario: The standalone outbox interval rejects invalid values before starting
      Given AGENTBOARD_OUTBOX_POLL_MS is zero, negative, or not an integer
      When the outbox entrypoint parses its environment
      Then it throws a positive-integer configuration error
      And it does not start the polling worker

    @gap
    Scenario: Server resource creation precedes public URL validation
      Given AGENTBOARD_PUBLIC_URL is missing
      When server/main.ts starts
      Then it creates the pool before checking the public URL
      And startup fails before Fastify listens
      And the validation order is not yet a single fail-fast configuration phase

  Rule: External requests need bounded, observable retry behavior
    @gap
    Scenario: An API client request can wait for fetch without a configured timeout
      Given the typed API client performs a request through AgentBoardApiTransport
      When fetch never resolves
      Then the current transport has no request timeout or abort deadline
      And no bounded retry/backoff or structured transport telemetry is emitted by that client

    @gap
    Scenario: Runner polling suppresses provider failures from operational telemetry
      Given runProductResetRunner catches a provider, registration, or API failure
      When the polling loop continues
      Then it deliberately suppresses the error body and does not log a structured failure event
      And operators cannot distinguish repeated transient failures from normal polling

    @future
    Scenario: Provider and control-plane calls use deadlines, bounded backoff, and safe telemetry
      Given Jira, Confluence, GitHub, AgentBoard, or a runner child operation is attempted
      When its deadline or retry policy is reached
      Then the operation aborts with a typed retryability outcome
      And telemetry records safe category, attempt, lease, and correlation data without credentials or bodies

  Rule: Shutdown must await work that can hold a lease
    @gap
    Scenario: Standalone outbox stop does not await an in-flight processor
      Given a Product Reset outbox process promise is active
      When shutdown calls worker.stop
      Then the timer is cleared and an owned pool is ended
      But the in-flight promise is not awaited before shutdown returns

    @future
    Scenario: Shutdown stops claims and drains or safely fences in-flight work
      Given SIGTERM arrives during an outbox or runner operation
      When the process shuts down
      Then it stops new claims, awaits or cancels in-flight work, releases resources, and preserves a recoverable lease state
