# Card: DM-012 — persistence-seams-and-invariants
# Status: @implemented
# Evidence:
# - packages/core/src/product-reset/infra/pg/collaborativeEditUnitOfWork.ts:1-611
# - packages/core/src/product-reset/infra/pg/agentJobs.ts:38-320
# - packages/core/src/product-reset/infra/pg/outboxJobs.ts:1-369
# - packages/core/src/product-reset/infra/pg/collaborativeEditSessions.ts:400-770
# - packages/core/src/product-reset/infra/pg/executionSessions.ts:45-194
# - packages/core/src/product-reset/infra/pg/jiraWorkItems.ts:1-176
# - packages/core/src/product-reset/infra/pg/runnerRegistrations.ts:1-189
# - packages/core/src/product-reset/infra/pg/projectRepositories.ts:1-156
# - packages/core/src/product-reset/infra/pg/productResetPersistence.ts:1-432
# - packages/core/src/product-reset/infra/pg/collaborativeEditUnitOfWork.integration.test.ts:123-164
# - packages/core/src/product-reset/infra/pg/collaborativeEditUnitOfWork.test.ts:1-16
# - packages/core/migrations/001_init.sql:208-314,416-475

@implemented @mvp
Feature: DM-012 Canonical unit-of-work and raw PostgreSQL persistence seams
  Background:
    Given the application uses a project-scoped transaction and canonical unit of work
    And the deep PostgreSQL helpers remain available as separate persistence seams

  Rule: Canonical UoW idempotency compares ownership while raw enqueue conflict returns the existing row
    @implemented
    Scenario: The CollaborativeEdit UoW rejects a reused job or outbox key with different ownership
      Given a job or Jira outbox row already exists for a project/idempotency key
      When the canonical UoW enqueues a different subject, stage, or payload
      Then it compares the existing ownership and payload
      And it returns an idempotency conflict without mutating the existing row

    @gap
    Scenario: A raw job or outbox enqueue returns an existing key without comparing its payload
      Given a direct raw PG enqueue uses an existing project/idempotency key
      When the requested subject or payload differs
      Then the raw helper returns the existing row through ON CONFLICT
      And payload comparison is not performed at that raw seam
      And callers must use the canonical UoW when the ownership invariant is required

  Rule: Domain transitions and persistence transitions are separate boundaries
    @implemented
    Scenario: Application lifecycle code applies the domain transition graph
      Given a CollaborativeEdit or Execution aggregate is loaded through its application port
      When ordinary lifecycle code requests an illegal terminal transition
      Then the domain returns an illegal-transition failure
      And the application transaction does not commit the mutation

    @gap
    Scenario: Raw session transition helpers accept any enum transition allowed by SQL
      Given a raw collaborative-edit or execution session row and an optional expected status
      When transitionCollaborativeEditSession or transitionExecutionSession is called
      Then it checks the optional current status but does not evaluate the domain graph
      And a database-valid but product-invalid enum transition can be written through that seam

  Rule: Application persistence uses version CAS but its raw conflict is not a typed transport error
    @implemented
    Scenario: A stale whole-session save loses the version compare-and-set
      Given another transaction has incremented a session version
      When the application saves the stale session snapshot
      Then the SQL update affects zero rows
      And the persistence adapter raises a generic concurrent-session error
      And the Product Reset error mapper does not give that generic error a dedicated stale code

  Rule: Outbox retry and worker kind handling have explicit current limits
    @implemented
    Scenario: A raw failed or dead-letter outbox row is retried with attempts reset
      Given a failed or dead-letter outbox row
      When retryOutboxJob is invoked at the raw persistence seam
      Then the same row is reset to pending with attempts equal to zero
      And canonical worker ownership and payload checks remain the caller's responsibility

    @gap
    Scenario: A generic outbox kind is durable but is not processed by the Product Reset worker
      Given an outbox row has a kind other than jira_workspace_link or jira_issue_update
      When the Product Reset worker runs
      Then it does not claim or acknowledge that row
      And the generic row remains for another processor or until its own lifecycle handles it

  Rule: Deep runner and repository mutations are not public Product Reset operations
    @gap
    Scenario: Raw runner status or repository enabled seams exist without a public operation
      Given a caller imports the deep PG runner or repository repository
      When it invokes runner status/revocation or repository enabled mutation
      Then the row can be changed subject to SQL scope
      But ProductResetApplicationService, HTTP routes, and typed client resources do not expose that operation

  Rule: Jira work-item identity conflicts are rejected by the canonical upsert
    @implemented
    Scenario: A Jira external identity changes integration or canonical locator
      Given a project/provider/external-id or issue-key row already exists
      When an upsert supplies a different integration, site, project key, or issue key
      Then the existing row is not silently overwritten
      And the operation fails rather than creating a second conflicting identity

  @gap
  Rule: Raw SQL constraints are weaker than persistence payload schemas
    @gap
    Scenario: A raw conversation reference can target an answer or a closed question
      Given conversation_turns and active_question_id use only the compound id/session foreign key
      When a direct SQL caller points question_id or active_question_id at a row of the wrong turn type or status
      Then the foreign key can accept the identifier if the session matches
      And the canonical conversation application path remains stricter than this raw seam

    @gap
    Scenario: A raw outbox payload is checked as an object but not as a provider patch
      Given an outbox row has a JSON object payload and kind `jira_issue_update`
      When a direct SQL caller omits the nested Jira identity or sends an invalid patch object
      Then the SQL object check alone does not validate the nested contract
      And the canonical `outboxJobs` Zod payload schemas are bypassed by that raw insert

    @gap
    Scenario: SQL does not enforce every status and proposal combination
      Given a collaborative-edit row satisfies the enum and all-or-none proposal checks
      When a raw caller writes a product-invalid status/proposal combination not prohibited by the baseline checks
      Then PostgreSQL can accept the enum-valid row
      And only the canonical application transition and proposal policy can reject it

    @gap
    Scenario: SQL allows attempts above max_attempts unless the worker query filters them
      Given an agent_jobs or outbox_jobs row has attempts greater than max_attempts
      When a raw insert or update reaches PostgreSQL
      Then the non-negative attempts and positive max_attempts checks still pass
      And no database check enforces attempts less than or equal to max_attempts
      And the canonical claim query remains the current operational guard
