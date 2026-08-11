# Card: DM-004 — human-agent-conversation
# Status: @implemented
# Evidence:
# - packages/contracts/src/product-reset/conversation.ts:8-50
# - packages/contracts/src/product-reset/agent-jobs.ts:66-86
# - packages/core/src/product-reset/domain/transitions.ts:86-138,196-271
# - packages/core/src/product-reset/application/useCases.ts:534-743
# - packages/core/src/product-reset/infra/pg/conversationTurns.ts:133-223
# - packages/core/src/product-reset/application/useCases.test.ts:573-655
# - packages/core/src/product-reset/infra/pg/collaborativeEditUnitOfWork.integration.test.ts:165-224

@implemented @mvp
Feature: DM-004 Structured human-agent conversation
  Background:
    Given a CollaborativeEdit session has a fenced collaborative-edit job
    And conversation turns are scoped by both project and session

  Rule: Agent questions are structured and at most one remains unanswered
    Scenario: A valid agent question pauses the session for a human
      Given the agent returns a non-empty prompt, rationale, and evidence array
      When the fenced job is completed with a question result
      Then the job becomes succeeded
      And one question turn is appended with `open` status
      And the session becomes `needs_human` with that question active

    Scenario: A second unanswered question is rejected
      Given the session already has an unanswered question
      When another agent job returns a question
      Then the result is rejected with the one-open-question invariant
      And the transaction leaves the job running and the session unchanged

    Scenario: Invalid question content is rejected
      Given an agent question has an empty prompt, empty rationale, empty expected answer, or invalid evidence
      When the job completion is parsed or validated
      Then the operation returns an invalid-question error
      And no conversation turn is committed

  Rule: Job result replay is idempotent
    Scenario: The same successful question result is replayed
      Given a job already succeeded with a particular question result
      When the runner submits the same result again with the same lease envelope
      Then the response is `already_succeeded`
      And no second question turn is created

    Scenario: A different result reuses a completed job key
      Given a job already succeeded with one question result
      When the runner submits a different question result for that job
      Then the operation returns `idempotency_conflict`
      And the persisted turn remains the original turn

  Rule: Human answers close one question and schedule one continuation
    Scenario: A human answers the active question
      Given the session is `needs_human` and the requested question is open
      When an authenticated human posts a non-empty answer and idempotency key
      Then the answer turn records the authenticated actor
      And the question closes
      And the session becomes `agent_working`
      And exactly one continuation collaborative-edit job is enqueued

    Scenario: Answer replay does not duplicate the continuation
      Given an answer with an idempotency key is already persisted
      When the same question, answer, and actor are submitted again
      Then the response is `already_answered`
      And no second answer turn or continuation job is created

    Scenario: Concurrent answers are serialized
      Given two transactions answer the same open question concurrently
      When both attempt to close and insert the answer
      Then exactly one transaction succeeds
      And the other writes no answer or continuation job

    Scenario: A closed or foreign question cannot be answered
      Given the question is already answered, absent, or belongs to another project/session
      When a human posts an answer
      Then the operation returns `question_not_open` or not-found
      And no answer is committed
