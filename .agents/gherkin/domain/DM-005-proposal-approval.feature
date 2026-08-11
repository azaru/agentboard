# Card: DM-005 — proposal-approval
# Status: @implemented
# Evidence:
# - packages/contracts/src/product-reset/collaborative-edit.ts:47-120
# - packages/contracts/src/product-reset/jira.ts:82-122
# - packages/core/src/product-reset/application/useCases.ts:614-872
# - packages/core/src/product-reset/infra/pg/collaborativeEditSessions.ts:683-770
# - packages/core/src/product-reset/application/transaction.ts:8-35
# - packages/core/src/product-reset/application/useCases.test.ts:657-792
# - packages/core/src/product-reset/infra/pg/collaborativeEditUnitOfWork.integration.test.ts:234-274
# - packages/server/src/http/routes/productReset.test.ts:212-231

@implemented @mvp
Feature: DM-005 Jira proposal and human approval
  Background:
    Given a CollaborativeEdit session has a canonical base Jira revision/hash
    And the agent can submit only the documented Jira patch fields

  Rule: A proposal is bound to the current session base
    Scenario: A valid proposal becomes draft ready
      Given the session is `agent_working`, has no open question, and has no pending patch
      When the agent returns a non-empty allowed patch with the session base revision
      Then the server assigns a proposal id
      And stores patch, rationale, evidence, and proposed-against revision
      And the session becomes `draft_ready`

    Scenario: A stale proposal is rejected transactionally
      Given the agent proposes against a revision/hash different from the session base
      When the fenced job is completed
      Then the operation returns `base_revision_conflict`
      And the job remains running
      And the session has no proposal

    Scenario: A proposal cannot bypass an unanswered question or existing patch
      Given the session has an open question or an existing pending patch
      When the agent submits a proposal
      Then the operation returns an invalid-agent-result conflict
      And no proposal is committed

  Rule: Approval rereads Jira and never overwrites drift
    Scenario: Jira drift is returned as a visible approval conflict
      Given a `draft_ready` proposal based on revision/hash `R1`
      And Jira now reports revision/hash `R2`
      When an admin approves with expected revision `R1`
      Then the response is `outcome: conflict` with `status: draft_ready`
      And it includes expected `R1` and actual `R2`
      And no Jira update outbox row is created

    Scenario: Matching approval creates one publication intent
      Given the proposal id and expected revision/hash match both session and current Jira
      When an admin approves with an idempotency key
      Then one Jira update outbox job is enqueued with the expected base revision and patch
      And the session becomes `publishing`
      And the HTTP response is an accepted publishing result

  Rule: Approval and session writes use optimistic concurrency and replay checks
    Scenario: A concurrent session change loses the compare-and-set
      Given a session row has version `V`
      When a save attempts to update it with a stale expected version
      Then PostgreSQL updates zero rows
      And the operation reports that the session changed concurrently

    Scenario: An approval replay is exact
      Given a session is already publishing or completed with publication metadata
      When the same proposal id, expected revision, and idempotency key are submitted
      Then the approval is replayed without a second outbox job

    Scenario: A replay with a different proposal, revision, or key is rejected
      Given publication metadata already exists
      When any approval identity or optimistic-concurrency value differs
      Then the operation returns proposal, revision, or idempotency conflict
