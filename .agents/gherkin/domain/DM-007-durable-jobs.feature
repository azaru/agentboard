# Card: DM-007 — durable-jobs
# Status: @implemented
# Evidence:
# - packages/contracts/src/product-reset/agent-jobs.ts:29-169
# - packages/core/src/product-reset/infra/pg/agentJobs.ts:38-320
# - packages/core/migrations/001_init.sql:254-329
# - packages/core/src/product-reset/application/productResetService.ts:312-320,458-519
# - packages/core/src/product-reset/application/productResetService.ts:425-519
# - packages/core/src/product-reset/infra/pg/productResetPersistence.integration.test.ts:129-315
# - packages/contracts/src/product-reset/product-reset.test.ts:258-326

@implemented @mvp
Feature: DM-007 Durable project-scoped agent jobs with leases and fencing
  Background:
    Given an agent job belongs to exactly one project-scoped CollaborativeEdit or Execution subject
    And the durable payload contains only primitive, session id, and stage

  Rule: Enqueue is canonical and idempotent
    Scenario: A job is enqueued with its matching subject
      Given a CollaborativeEdit stage or the `implementation` Execution stage
      When the queue receives the project, subject, stage, and idempotency key
      Then it stores exactly one matching job payload
      And the persisted job does not contain a lease, job id, Jira snapshot, or source body

    Scenario: Reusing a job key with a different subject is rejected
      Given an idempotency key already belongs to one project/primitive/session/stage
      When another enqueue reuses that key for a different subject
      Then the queue reports an idempotency/ownership conflict
      And it does not mutate the original job

  Rule: Claims use SKIP LOCKED and assign a lease fence
    Scenario: An eligible worker claims a due job
      Given a queued job, or a failed/expired running job that is below its attempt limit
      When a worker with matching primitive capability claims it
      Then the job becomes `running`
      And attempts increment
      And owner, expiry, and a fresh fencing token are returned separately from the durable job

    Scenario: Concurrent workers do not claim the same row
      Given multiple workers claim the same project queue
      When PostgreSQL evaluates the claim query
      Then row locking with `FOR UPDATE SKIP LOCKED` gives the job to at most one claim per attempt

  Rule: Every post-claim mutation is a fenced compare-and-set
    Scenario: The current worker heartbeats or completes before expiry
      Given a running job with matching owner and fencing token
      When the lease is still unexpired
      Then heartbeat extends the lease or completion stores the result and clears lease columns

    Scenario: A stale or expired worker cannot mutate a reclaimed job
      Given the original lease expired and a second worker reclaimed the job with a new fence
      When the original worker heartbeats, completes, or fails
      Then the mutation returns null/stale-fence
      And the second worker's running job remains authoritative

  Rule: Job failures distinguish retryable and terminal outcomes
    Scenario: A retryable failure is scheduled again
      Given a running job and a retryable failure
      When the owner fails it with a valid fence
      Then the job becomes `failed`, clears its lease, and receives a future availability time

    Scenario: A non-retryable failure is terminal
      Given a running job and `retryable: false`
      When the owner fails it with a valid fence
      Then the job becomes `cancelled`
      And it is not returned by a later claim

  Rule: Raw enqueue and post-claim context paths have explicit current boundaries
    @gap
    Scenario: The deep raw job enqueue seam does not compare a conflicting payload
      Given a raw PostgreSQL job row already exists for a project and idempotency key
      When a direct helper enqueues another subject, stage, or payload with that key
      Then ON CONFLICT returns the existing row
      And the canonical subject/payload comparison is not performed by that raw helper

    @gap
    Scenario: CollaborativeEdit context failure does not fail the claimed session
      Given a CollaborativeEdit job was claimed and its session is agent_working
      When registration or read-through context assembly fails
      Then the job receives a retryable failure
      And the session remains agent_working until a separate lifecycle operation changes it
