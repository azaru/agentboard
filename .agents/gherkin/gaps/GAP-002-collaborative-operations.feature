# Card: GAP-002 — collaborative-operations
# Status: @gap
# Current public operations are create/list/get, answer, approve, and runner
# job mutations. Reject/cancel/public retry scenarios are target behavior.

# Actor/capability
# authorized project administrator or product operator.

# Evidence:
# Evidence of absence and internal retry seam:
# - packages/server/src/http/routes/productReset.ts:144-232 (create/list/get/
#   workspace/answer/approve only)
# - packages/core/src/product-reset/application/productResetService.ts:130-150
#   (no reject/cancel/retry session methods)
# - packages/core/src/product-reset/application/useCases.ts:878-959
#   (internal retryPublish reopens the existing publication ownership)
# - packages/core/src/product-reset/application/productResetService.ts:425-519
#   (post-claim context failure marks a CollaborativeEdit job but leaves the session agent_working)
# - packages/api-client/src/resources/productReset.ts:1-388
#   (no public collaborative reject/cancel/retry resource)
# - packages/web/src/screens/WorkspaceScreen.tsx:60-90 (answer/approve UI,
#   no reject/cancel/retry action)

@gap @future @phase_2
Feature: GAP-002 Collaborative edit reject, cancel, and public retry operations

  Background:
    Given a project-scoped collaborative-edit session is visible to an authorized actor

  Rule: Internal publication retry is an observed seam, but public retry is absent
    Scenario: Core reopens a failed publication with the original ownership
      Given a failed publication retains its original outbox job id
      When the internal `retryPublish` use case is invoked
      Then it reopens the session for publication without creating a second Jira update job
      And no ProductResetApplicationService, HTTP route, typed client method, or web control exposes that retry
      And the gap is the missing public service, HTTP, client, and UI operation

  Rule: Current post-claim failure does not provide a complete session retry lifecycle
    @gap
    Scenario: A CollaborativeEdit context failure leaves the session agent working
      Given a claimed CollaborativeEdit session is agent_working
      When registration or context assembly fails
      Then the current service marks the job retryable failed
      But it does not transition the session to failed
      And the target public retry operation cannot yet rely on a durable failed-session state

  Rule: A human should be able to reject a draft without publishing Jira
    Scenario: An administrator rejects a proposal
      Given a session is draft_ready and contains an unapproved proposal
      When the administrator chooses reject with an idempotency key and reason
      Then the session should transition to a durable rejected outcome
      And no Jira patch or publication outbox effect should be created

  Rule: A human should be able to cancel an in-flight collaboration
    Scenario: An administrator cancels an agent-working session
      Given a session is queued or agent_working
      When the administrator chooses cancel
      Then the open agent job should be fenced and cancelled
      And the session should expose a durable cancelled status

  Rule: Retry should be an explicit, authorized, idempotent operation
    Scenario: An administrator retries a retryable failed session
      Given a session failed because of a retryable runner/provider/context failure
      When the administrator submits a retry with an idempotency key
      Then one new durable job should be enqueued and the session should return to queued

    Scenario: A non-retryable or stale retry is rejected
      Given a session failure is non-retryable, already completed, or belongs to another project
      When a retry request is submitted
      Then the request should fail without enqueueing another job
