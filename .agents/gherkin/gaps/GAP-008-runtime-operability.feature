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
    @gap
    Scenario: The standalone outbox parser accepts parseInt prefixes
      Given AGENTBOARD_OUTBOX_POLL_MS is `1.5` or `1000junk`
      When the outbox entrypoint parses its environment
      Then it accepts intervals `1` or `1000` because `parseInt` stops at the first non-digit
      And this permissive behavior is not strict integer validation

    @gap
    Scenario: The standalone outbox interval rejects non-positive parsed values
      Given AGENTBOARD_OUTBOX_POLL_MS parses as NaN, zero, or a negative number
      When the outbox entrypoint parses its environment
      Then it throws a positive-integer configuration error
      And it does not start the polling worker
      And an absent or blank value uses the 30,000 millisecond default instead of throwing

    @future
    Scenario: A strict outbox interval parser rejects fractional and trailing input
      Given AGENTBOARD_OUTBOX_POLL_MS is `1.5` or `1000junk`
      When the future configuration validator parses its environment
      Then it rejects the value instead of accepting a numeric prefix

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
