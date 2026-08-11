# Card: DM-008 — execution-lifecycle
# Status: @implemented
# Backend implementation is phase 2 and has no UI surface.
# Evidence:
# - packages/contracts/src/product-reset/execution.ts:16-113
# - packages/adapter-jira/src/productReset.ts:90-108,395-469
# - packages/adapter-jira/src/productReset.test.ts:78-103
# - packages/core/src/product-reset/application/productResetService.ts:520-553
# - packages/core/src/product-reset/infra/pg/productResetPersistence.ts:269-368
# - packages/core/src/product-reset/infra/pg/executionSessions.ts:4-194
# - packages/core/migrations/001_init.sql:181-201
# - packages/core/src/product-reset/infra/pg/productResetPersistence.integration.test.ts:911-974
# - packages/core/src/product-reset/application/productResetService.test.ts:34-82
# - packages/contracts/src/product-reset/product-reset.test.ts:329-375

@implemented @phase_2
Feature: DM-008 Execution backend lifecycle
  Background:
    Given a project-scoped Jira locator resolves to a canonical snapshot and repository context is available
    And the official Jira adapter checks the configured credential base against the locator before HTTP and validates project key, issue key, and optional issue id from the response payload
    And product policy expects the Jira issue to have been approved before Execution
    And the current backend does not verify or persist that approval provenance
    And the only Execution stage is `implementation`

  Rule: Execution creation is transactional and idempotent
    Scenario: An admin creates an implementation Execution from a locator snapshot
      Given a valid Jira locator and idempotency key
      When the Execution service reads Jira and persists the session
      Then it records the canonical Jira work item identity and revision/hash
      And creates a queued Execution session
      And enqueues one durable execution job with an implementation payload
      And core does not independently assert or store a preceding CollaborativeEdit approval/provenance reference

    Scenario: Repeating an Execution start replays the existing session
      Given an Execution already exists for the project, Jira work item, and start key
      When the same start key is submitted again
      Then the existing session id is returned
      And changed duplicate input does not create another session

  Rule: Execution claim starts the implementation run
    Scenario: A runner with execution/implementation capability claims
      Given a queued Execution job and an active paired runner
      When the runner claims it with a valid lease duration
      Then the job becomes running with a fenced lease
      And the Execution session becomes `running`
      And the claim context contains read-through Jira, repositories, and external context without local paths

  Rule: Execution results are schema-validated and repository-scoped
    Scenario: An execution completes with multiple repository deliveries
      Given an execution runner returns commits and optional pull requests for candidate repository identities
      When every evidence reference belongs to its delivery repository
      Then the result is accepted as `execution_completed`
      And the job becomes succeeded
      And the session becomes `completed`

    Scenario: Mismatched delivery evidence is rejected
      Given a delivery references repository A
      When one evidence reference identifies repository B
      Then the execution result fails contract validation
      And it is not accepted as a successful completion

    Scenario: An execution failure result is terminal at completion
      Given a running Execution job
      When the runner returns `execution_failed` with an error and `retryable: true`
      Then the result is stored as a succeeded job result
      And the Execution session becomes `failed`

  Rule: Execution claims and results remain separate from CollaborativeEdit
    Scenario: A CollaborativeEdit result is submitted to an Execution job
      Given a job payload with primitive `execution`
      When completion supplies a question or proposal result
      Then the service rejects the result as an execution conflict
      And it does not transition the Execution session to completed

  Rule: Execution completion has current implementation and membership boundaries
    @gap
    Scenario: Evidence matches a delivery without proving repository mapping membership
      Given every evidence reference identifies the same repository as its delivery
      And that repository is not present in the project's persisted mapping table
      When the current completion service validates the result
      Then contract validation can still accept the result
      And no independent mapped-repository membership check is performed

    @gap
    Scenario: The public execution path skips the declared verifying state
      Given a running Execution job returns an execution_completed result
      When the persistence service records the fenced result
      Then it transitions the session directly from running to completed
      And the verifying enum exists in the contract but is not reached by this service path

    @gap
    Scenario: Raw execution failure can write a broader status transition than the service
      Given a queued, running, or verifying execution row is available to the deep PG helper
      When the raw failure helper is called directly
      Then it can transition any non-completed status to failed
      And the application service's narrower running-to-failed lifecycle is not applied at that seam
