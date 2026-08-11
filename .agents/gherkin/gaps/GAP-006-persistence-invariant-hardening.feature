# Card: GAP-006 — persistence-invariant-hardening
# Status: @gap
# Evidence:
# - packages/core/src/product-reset/infra/pg/agentJobs.ts:129-320
# - packages/core/src/product-reset/infra/pg/outboxJobs.ts:131-369
# - packages/core/src/product-reset/infra/pg/collaborativeEditSessions.ts:400-770
# - packages/core/src/product-reset/infra/pg/executionSessions.ts:131-194
# - packages/core/src/product-reset/infra/pg/collaborativeEditUnitOfWork.ts:309-611
# - packages/core/src/db.ts:8-27
# - packages/core/migrations/001_init.sql:50-62,121-485

@gap @future @phase_2
Feature: GAP-006 Persistence invariant hardening
  Background:
    Given canonical application use cases and deep PostgreSQL helpers coexist
    And a Product Reset aggregate must remain valid across every persistence entry point

  Rule: Raw persistence seams should enforce the same ownership and transition invariants as the UoW
    @gap
    Scenario: A raw idempotency conflict must compare subject and payload
      Given an existing job or outbox key belongs to a different subject or payload
      When a raw helper receives that key
      Then it should return a typed ownership conflict
      And it should never silently return the unrelated existing row

    @gap
    Scenario: A raw status mutation must use the canonical transition graph
      Given a session is terminal or otherwise cannot make the requested transition
      When any persistence adapter requests that status
      Then it should reject the transition with the same domain error as the application path

  Rule: Concurrency errors and transaction cleanup should be typed and recoverable
    @gap
    Scenario: A stale version save returns a stable conflict
      Given a session version has advanced since a caller read it
      When the caller saves the stale aggregate
      Then the boundary should return a stable optimistic-concurrency error
      And rollback should preserve the winning aggregate and the original failure

  Rule: Relational checks should cover every aggregate reference
    @gap
    Scenario: A cross-project or incomplete aggregate write is attempted
      Given a job, outbox effect, publication, runner, repository, or Jira work item references mismatched project state
      When the transaction persists it
      Then a compound FK/check should reject the write before a partially valid aggregate is visible
      And the invariant should be covered by an integration test

    @gap
    Scenario: A raw conversation FK should require a question target with the expected open state
      Given a direct SQL caller supplies question_id or active_question_id for a conversation row
      When the referenced row belongs to the same session but is an answer or already answered question
      Then the current compound FK can accept the identifier
      And the future invariant must validate turn type and open-question state before commit

    @gap
    Scenario: A raw outbox insert should validate the complete Jira payload contract
      Given a direct SQL caller inserts a `jira_issue_update` object payload
      When the nested Jira identity, patch, or execution/collaborative subject is malformed
      Then the current SQL checks only object/presence and selected subject columns
      And the future invariant must apply the canonical provider payload schema at every persistence entry point

    @gap
    Scenario: Raw status and retry writes should enforce all lifecycle relationships
      Given a raw caller writes an enum-valid session status or attempts/max_attempts pair
      When the status/proposal relationship is product-invalid or attempts exceeds max_attempts
      Then the current baseline can accept the row
      And the future invariant must reject it consistently with the canonical application service
