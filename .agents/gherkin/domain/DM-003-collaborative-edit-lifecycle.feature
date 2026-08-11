# Card: DM-003 — collaborative-edit-lifecycle
# Status: @implemented
# Evidence:
# - packages/contracts/src/product-reset/collaborative-edit.ts:18-79
# - packages/core/src/product-reset/application/useCases.ts:343-531
# - packages/core/src/product-reset/domain/transitions.ts:20-83
# - packages/core/src/product-reset/infra/pg/collaborativeEditUnitOfWork.ts:309-367,431-484
# - packages/core/migrations/001_init.sql:97-179
# - packages/core/src/product-reset/application/useCases.test.ts:433-554
# - packages/core/src/product-reset/application/productResetService.ts:425-519
# - packages/core/src/product-reset/infra/pg/collaborativeEditUnitOfWork.integration.test.ts:123-164

@implemented @mvp
Feature: DM-003 CollaborativeEdit session lifecycle
  Background:
    Given a project-scoped Jira locator resolves to a canonical Jira identity and snapshot
    And the CollaborativeEdit unit of work uses the project-scoped transaction

  Rule: A session starts queued with durable initial effects
    Scenario: A business refinement starts a CollaborativeEdit
      Given stage `business_refinement` and a non-empty idempotency key
      When the authenticated client creates the session
      Then Jira is read before persistence
      And the canonical Jira identity and initial revision/hash are recorded
      And the session status is `queued`
      And one Jira workspace-link outbox job and one initial collaborative-edit agent job are enqueued

    Scenario: Technical resolution uses the same canonical lifecycle
      Given stage `technical_resolution` and a valid Jira locator
      When the client creates the session
      Then the session is queued with a `technical_resolution` collaborative-edit job
      And no implementation job is created

    Scenario: Repeating the same start is idempotent
      Given a session already exists for the project, Jira work item, stage, and start key
      When the same start is submitted again
      Then the existing session is returned as `already_started`
      And no second workspace-link or initial agent job is enqueued

    Scenario: A Jira identity mismatch is rejected
      Given the Jira reader returns an issue different from the requested locator or integration
      When the session is started
      Then the operation returns a Jira issue mismatch
      And no session, work item, workspace link, or agent job is committed

  Rule: Session status transitions are explicit
    Scenario: A queued session becomes agent working only after claim
      Given a queued CollaborativeEdit agent job
      When an eligible runner claims it
      Then the job has a running lease
      And the session transitions to `agent_working`

    Scenario: Execution work is not consumed by the collaborative policy
      Given only an implementation/execution job is queued
      When the CollaborativeEdit claim use case runs
      Then it returns an empty claim
      And the execution job remains queued

    Scenario: An illegal terminal transition is rejected
      Given a session in `completed` or `failed`
      When ordinary lifecycle code requests another CollaborativeEdit status
      Then it returns `illegal_transition`
      And the terminal session is unchanged

  Rule: Domain failures roll back transaction-owned effects
    Scenario: Initial job enqueue failure leaves no partial start
      Given session creation has recorded its Jira snapshot and workspace-link intent
      When the initial agent job cannot be enqueued
      Then the unit of work rolls back the session, snapshot, and link outbox row

  Rule: Post-claim context failures expose a current CollaborativeEdit recovery seam
    @gap
    Scenario: A claimed CollaborativeEdit job can fail while its session remains agent working
      Given a CollaborativeEdit job has been claimed and its session is agent_working
      When runner registration, capability, or ephemeral context assembly fails
      Then the job is marked retryable failed
      And the CollaborativeEdit session remains agent_working in the current service path
      And Execution context failures differ by returning the Execution session to queued

  Rule: Canonical application transitions are stricter than raw persistence helpers
    @gap
    Scenario: A raw session transition can bypass the domain graph
      Given a session row is available through the deep PG helper
      When the raw transition helper receives a SQL-valid target status
      Then it checks only the optional expected status
      And it does not apply the legal domain transition graph enforced by ordinary use cases
