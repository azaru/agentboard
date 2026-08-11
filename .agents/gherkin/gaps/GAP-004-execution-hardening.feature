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
# - packages/adapter-jira/src/productReset.ts:90-108,395-469
#   (the adapter compares the configured credential base with the locator before
#   HTTP, then validates project/key/optional id from the response payload)
# - packages/adapter-jira/src/productReset.test.ts:78-103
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
#   (core creates from the adapter snapshot without an independent approval
#   provenance assertion)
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

  Rule: Core Execution does not independently enforce durable approval provenance
    @gap
    Scenario: An unlinked Jira locator can currently start Execution
      Given the official Jira adapter has validated the locator identity
      And no published CollaborativeEdit approval is durably linked to the Jira issue
      When an admin submits the valid Execution locator and idempotency key
      Then the current backend still reads the snapshot, creates a queued session, and enqueues the implementation job
      And core does not perform the independent approval/provenance assertion required by product policy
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

  Rule: The Jira adapter validates configured base and payload identity before core Execution policy
    @implemented
    Scenario: The official Jira adapter rejects a stale or mismatched locator
      Given execution creation receives a site/project/key/id locator
      And either the configured credential base differs from the locator site or the response payload has a different project key, issue key, or issue id
      When the adapter validates the configured base before HTTP and then compares the payload identity
      Then the read fails with a validation error before core can enqueue a job

  Rule: Execution retry semantics should be explicit

    Scenario: A retryable execution failure is retried once with idempotency
      Given a retryable context/provider/verification failure
      When an authorized retry is submitted with the same idempotency key
      Then one queued execution job should exist and terminal non-retryable failures should not be retried

  Rule: Current completion validates delivery evidence but not mapping membership
    @gap
    Scenario: A delivery can use an identity not registered in the project mapping
      Given a running Execution job returns a delivery repository identity
      And its evidence paths match that delivery repository
      But the repository is not present in the project's persisted mapping table
      When the current completion service validates the result
      Then contract validation can succeed and the session can complete
      And no independent mapped-repository membership check is performed
