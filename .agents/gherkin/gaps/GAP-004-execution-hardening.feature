# Card: GAP-004 — execution-hardening
# Status: @gap
# Current execution can transition queued -> running ->
# completed/failed; the verifying/read-model/reconciliation behavior below is
# target behavior, not a claim about current behavior.

# Actor/capability
# execution runner, execution coordinator, and administrator.

# Evidence:
# Evidence of current behavior:
# - packages/contracts/src/product-reset/execution.ts:18-36 (verifying exists in
#   the public enum, but no verification result/read model is defined)
# - packages/core/src/product-reset/infra/pg/executionSessions.ts:76-99,131-179
# - packages/core/src/product-reset/infra/pg/productResetPersistence.ts:293-331
#   (claim transitions queued -> running and completion directly completes/fails)
# - packages/api-client/src/resources/productReset.ts:390-440
#   (create/list/get session only; no delivery resource)
# - packages/contracts/src/product-reset/execution.ts:66-90 (delivery schema
#   validates internal evidence identity, not claimed-repository membership)
# - packages/core/src/product-reset/infra/pg/productResetPersistence.ts:334-368
#   (context failures are always retryable)
# - packages/core/src/product-reset/application/productResetService.ts:520-526
#   (creation reads any locator/snapshot without approval provenance)
# - packages/core/migrations/001_init.sql:181-201
#   (execution_sessions has no approved CollaborativeEdit reference)

@gap @future @phase_2
Feature: GAP-004 Execution verification, result read model, approval provenance, locator validation, and retry semantics

  Background:
    Given an execution job has been claimed for a canonical Jira issue and N repositories

  Rule: Execution should enter an explicit verifying state before completed
    Scenario: A runner reports implementation complete
      Given the runner returned commits and optional pull requests
      When the coordinator receives the fenced result
      Then the execution should transition running -> verifying
      And a verifier should check repository identity, branch, commit, and pull request state
      And only a successful verification should transition verifying -> completed

    Scenario: Verification fails or the provider cannot be reached
      Given a delivery references an unclaimed repository, wrong branch/SHA, invalid PR, or a transient provider failure
      When verification runs
      Then the execution should remain diagnosable as verifying or failed with a typed retry policy
      And it should not report completed

  Rule: Approval provenance is not enforced by the current Execution backend
    Scenario: An unlinked Jira locator can currently start Execution
      Given no published CollaborativeEdit approval is linked to the Jira issue
      When an admin submits the valid Execution locator and idempotency key
      Then the current backend still reads the snapshot, creates a queued session, and enqueues the implementation job
      And the target hardening behavior is to require a durable approved-issue reference before enqueueing

  Rule: Execution deliveries should be queryable without reopening the runner payload
    Scenario: An administrator opens a completed execution
      Given the verifier accepted one or more repository deliveries
      When the execution read model is requested
      Then it should return deliveries, commit/PR metadata, evidence, and verification timestamps

    Scenario: A failed execution is read after a retry or terminal failure
      Given a delivery or job failed
      When the administrator requests the execution
      Then the read model should expose failure category, retryable state, attempts, and the next action

  Rule: Execution locator validation and retry semantics should be explicit
    Scenario: A human locator is stale or mismatches the canonical Jira issue
      Given execution creation receives a site/project/key/id locator that does not match the provider snapshot
      When the execution is created
      Then creation should fail with a stable locator conflict before a job is enqueued

    Scenario: A retryable execution failure is retried once with idempotency
      Given a retryable context/provider/verification failure
      When an authorized retry is submitted with the same idempotency key
      Then one queued execution job should exist and terminal non-retryable failures should not be retried
