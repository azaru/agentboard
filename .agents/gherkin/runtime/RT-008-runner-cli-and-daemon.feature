# Card: RT-008 — runner-cli-and-daemon

# Status: @implemented
# This card records the observable CLI and daemon behavior.  Transport calls
# and child-process execution are boundary simulations in unit tests.  The
# missing timeout, backoff, and graceful in-flight shutdown are future
# hardening, not implemented claims.

# Actor/capability
# customer-hosted runner operator invokes pairing or daemon mode; the daemon
# polls Product Reset and aborts on process signals.

# Evidence:
# - packages/runner/bin/agentboard-product-reset-runner.js:4-21
# - packages/runner/src/product-reset/entrypoint.ts:12-60
# - packages/runner/src/product-reset/config.ts:89-196
# - packages/runner/src/product-reset/pairing.ts:33-53
# - packages/api-client/src/http.ts:27-75
# - packages/server/src/outboxWorker.ts:14-90
# - packages/server/src/outboxWorker.test.ts:7-40
# - packages/runner/src/product-reset/config.test.ts:23-60

@implemented @boundary_simulated @mvp
Feature: RT-008 Runner CLI pairing, configuration loading, and daemon polling

  Background:
    Given a customer-hosted Product Reset runner is installed with its pairing or runtime YAML file

  Rule: Pairing accepts an explicit or environment pairing code and emits the bootstrap result at the CLI boundary
    Scenario: A positional pairing code exchanges successfully
      Given the command is `pair`, a valid pairing config path is the first argument, and a pairing code is the second argument
      When the runner CLI invokes `pairProductResetRunner`
      Then the helper exchanges the code without an API token or runner id
      And stdout contains one JSON record with runnerId, runnerKey, and runnerToken
      And the pairing helper does not persist or log the returned token

    Scenario: The pairing code falls back to AGENTBOARD_PAIRING_CODE
      Given the command is `pair`, the config path is present, and the positional pairing code is absent
      And AGENTBOARD_PAIRING_CODE contains a non-empty code
      When the CLI runs
      Then the CLI passes that environment value to the pairing helper

    Scenario: Pairing without a positional or environment code fails before exchange
      Given the command is `pair`, the config path is present, and no positional or environment pairing code exists
      When the CLI validates the pairing arguments
      Then it reports a failed CLI invocation
      And it does not call the pairing exchange

    Scenario: Pairing config or exchange failure is reduced to the CLI failure boundary
      Given the pairing file is missing, malformed, or the exchange rejects the code
      When the CLI catches the failure
      Then stderr contains the generic `[agentboard-product-reset-runner] failed` message
      And the process sets a non-zero exit code without printing a provider body or token

  Rule: Runtime mode uses the documented fallback path and the loader exposes its YAML semantics
    Scenario: Runtime mode falls back to runner-product-reset.yaml
      Given the first CLI argument is not `pair` or is absent
      When the CLI starts daemon mode
      Then it loads the first argument as a runtime config path or uses `./runner-product-reset.yaml`
      And it enters the Product Reset polling loop

    Scenario: A config token takes precedence over AGENTBOARD_TOKEN
      Given the YAML contains a non-empty token and AGENTBOARD_TOKEN contains a different token
      When `parseProductResetRunnerConfig` parses the YAML
      Then the returned token is the configured token
      And the environment token is not selected

    Scenario: AGENTBOARD_TOKEN is the fallback when config omits the token
      Given the YAML omits token and AGENTBOARD_TOKEN contains a non-empty token
      When `parseProductResetRunnerConfig` parses the YAML
      Then the returned token is the environment token
      And a blank or absent environment token produces a validation error

    @boundary_simulated
    Scenario: Token-file settings are not a supported precedence source
      Given the environment contains AGENTBOARD_TOKEN_FILE but no usable token and the YAML does not contain token
      When the runtime config is parsed
      Then the loader does not read a token file
      And parsing fails because token or AGENTBOARD_TOKEN is required
      And a YAML tokenFile key is rejected as an unknown key

    Scenario: YAML parse, file, unknown-key, and default handling is observable
      Given the runtime file is readable YAML with only the required fields and absolute mappings
      When the loader reads and parses it
      Then canonical defaults are applied for args, poll, lease, heartbeat, timeout, grace, output limits, runner version, and protocol version
      And unknown keys, malformed YAML, or a missing file raise a loader error before polling

  Rule: The daemon polls with current fixed-delay and signal behavior
    @boundary_simulated
    Scenario: A transient polling error is swallowed before the next fixed delay
      Given `runProductResetOnce` rejects during a daemon iteration
      When `runProductResetRunner` catches the iteration error
      Then it does not log the API error or response body
      And it waits the configured pollSeconds delay before attempting another iteration
      And no exponential backoff or jitter is applied by the current daemon

    @boundary_simulated
    Scenario: SIGINT or SIGTERM aborts the polling loop
      Given the daemon has installed one-shot SIGINT and SIGTERM handlers
      When either signal aborts the controller during polling or delay
      Then the active delay resolves and the loop stops without starting another claim
      And the signal listeners are removed when the daemon exits

    @gap @future
    Scenario: Normal polling currently leaves an abort listener on each completed delay
      Given a delay completes because its timer fires rather than because the signal aborts
      When the daemon begins another polling iteration
      Then the current delay helper has not removed that completed timer's abort listener
      And listener cleanup and bounded transport timeouts remain runtime-hardening work in GAP-005

    @gap @future
    Scenario: Runner transport hangs without an API-client deadline
      Given an AgentBoard heartbeat, claim, or mutation request does not resolve
      When the runner awaits the API client
      Then the current client has no request timeout or AbortSignal deadline
      And timeout classification, retry backoff, and observable safe failures remain GAP-005 behavior

  Rule: The standalone outbox entrypoint owns polling and pool lifecycle with current shutdown limits
    Scenario: The outbox worker parses its interval and runs an immediate non-overlapping processor
      Given AGENTBOARD_OUTBOX_POLL_MS is absent or contains a positive integer
      When `runOutboxWorkerFromEnv` starts `startStandaloneOutboxWorker`
      Then the default interval is 30000ms or the parsed positive interval
      And the worker runs once immediately by default and skips overlapping runs

    Scenario: A caller-owned outbox pool is not closed by worker stop
      Given `startStandaloneOutboxWorker` receives an existing pool and a processor seam
      When the worker stops after a run
      Then it clears its interval
      And it does not call end on the caller-owned pool

    @gap @future
    Scenario: Outbox stop currently does not await an active processor
      Given an outbox processor is still in flight when SIGINT or SIGTERM invokes stop
      When the standalone worker clears its interval and stops
      Then the current stop can end an owned pool without awaiting the in-flight processor
      And stop-drain, lease preservation, and recoverable shutdown remain GAP-005 behavior
