# Card: RT-001 — runner-pairing-and-config

# Status: @implemented
# Pairing/config are production behavior and API calls in unit
# tests are boundary simulations.

# Actor/capability
# project administrator creates a pairing; a customer-hosted runner exchanges
# it without a token and then operates project-scoped jobs.

# Evidence:
# - packages/server/src/http/routes/productReset.ts:234-257
# - packages/core/src/product-reset/infra/pg/runnerPairings.ts:62-65,109-221
# - packages/core/src/product-reset/infra/pg/productResetPersistence.ts:107-143
# - packages/runner/src/product-reset/pairing.ts:6-53
# - packages/runner/src/product-reset/config.ts:41-165,168-196,244-277
# - packages/contracts/src/product-reset/runner.ts:29-30,76-79
# - packages/runner/bin/agentboard-product-reset-runner.js:4-21
# - packages/runner/src/product-reset/pairing.test.ts:11-105
# - packages/runner/src/product-reset/config.test.ts:23-60

@implemented @boundary_simulated @mvp
Feature: RT-001 Runner pairing, scope, and configuration boundaries

  Background:
    Given Product Reset uses the canonical project and capability model

  Rule: A pairing code is project-scoped, one-time, and exchanged without a runner token
    Scenario: An administrator creates and a customer runner exchanges a pairing
      Given an administrator has access to project "project-1"
      And a not-yet-expired pairing code was created for that project
      And the customer runner has a runner key and pairing configuration but no API token or runner id
      When the runner posts the pairing code, key, name, protocol, and capabilities to the exchange route
      Then the exchange returns a runner id, runner key, and runner token exactly once
      And the pairing code is stored and looked up as a SHA-256 digest

    Scenario: A consumed, expired, unknown, or concurrently exchanged code cannot issue another token
      Given a pairing code is consumed, expired, unknown, or submitted by two concurrent exchanges
      When the exchange transaction locks the pairing record and attempts the consume compare-and-set
      Then an invalid exchange fails safely
      And concurrent exchanges have at most one winner

  Rule: Pairing rotates a runner key without exposing the returned secret to the control plane
    Scenario: Re-pairing the same runner key rotates its worker key
      Given an existing registration has an unreferenced worker API key
      When a later valid pairing for the same project and runner key is exchanged
      Then a new random worker token hash and registration are committed in one transaction
      And the old unreferenced API key is removed
      And the pairing helper does not write or log the returned token

  Rule: Runner capabilities and project scope are checked at the HTTP and core boundaries
    Scenario: A worker claims only work allowed by its token and registered stage
      Given a worker token is bound to project "project-1" and the primitive "collaborative_edit"
      And its paired registration includes stage "business_refinement"
      When the runner heartbeats and claims a compatible job for project "project-1"
      Then the claim is allowed

    Scenario: A token, project, primitive, stage, or lease owner mismatch is rejected
      Given a worker token has an empty scope, a different project, or an unsupported primitive or stage
      When it calls heartbeat, claim, complete, or fail
      Then the route or core service returns a forbidden or stale-fence error
      And the unrelated project or job is not mutated

  Rule: The runtime file rejects unknown keys and unsafe boundaries while retaining observed permissive seams
    Scenario: A valid runner configuration receives canonical defaults
      Given a configuration with an HTTP(S) URL, project id, token, runner id, command, args, and absolute mappings
      When the runner configuration is parsed
      Then unknown keys are rejected
      And poll, lease, heartbeat, timeout, grace, output limits, mappings, and capabilities are returned in canonical form

    Scenario: Unsafe configuration is rejected before polling
      Given a relative or duplicate local path, an URL with credentials or query, an empty token, invalid timing, or an invalid capability stage
      When the configuration is parsed
      Then parsing fails before a child process or API mutation can start

    @boundary_simulated @gap
    Scenario: Positive timing, argv, and token length validation is currently permissive
      Given the YAML contains a fractional positive pollSeconds, a very large positive timeoutSeconds, an argument with surrounding whitespace, or a token longer than the shared 4096-character RunnerToken contract
      When the runner configuration is parsed
      Then the current parser accepts positive fractions and has no upper bound for positiveNumber fields
      And it preserves argument strings without trimming them
      And it trims a non-empty token but does not enforce the shared runner-token length limit
      And the future target is GAP-009 — `Runner configuration applies strict numeric, token, and argument normalization`

  Rule: Library configuration and CLI bootstrap have separate secret-output boundaries
    @boundary_simulated
    Scenario: A configured token wins over the environment token
      Given both the YAML token and AGENTBOARD_TOKEN are non-empty and different
      When the runner configuration is parsed
      Then the configured token is selected
      And the environment token is not used

    @boundary_simulated
    Scenario: The pairing helper is silent while the CLI prints its bootstrap JSON
      Given a valid pairing exchange returns runnerId, runnerKey, and runnerToken
      When the library helper is called directly and the `pair` CLI prints its result
      Then the helper performs no file write or token log
      And the CLI writes one JSON result containing runnerToken to stdout
      And token handling after stdout remains the operator's process boundary
