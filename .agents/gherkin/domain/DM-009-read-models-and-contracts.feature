# Card: DM-009 — read-models-and-contracts
# Status: @implemented
# Evidence:
# - packages/contracts/src/product-reset/collaborative-edit.ts:33-68,75-120
# - packages/contracts/src/product-reset/execution.ts:26-100
# - packages/contracts/src/product-reset/jira.ts:61-122
# - packages/contracts/src/product-reset/repositories.ts:19-158
# - packages/contracts/src/wire/projectAdmin.ts:6-61
# - packages/contracts/src/wire/apiError.ts:1-8
# - packages/core/src/product-reset/application/productResetService.ts:272-356,540-553
# - packages/core/src/product-reset/infra/pg/productResetPersistence.ts:216-258
# - packages/server/src/http/errors.ts:8-16
# - packages/server/src/http/routes/productReset.ts:108-125
# - packages/contracts/src/product-reset/product-reset.test.ts:129-326

@implemented @mvp
Feature: DM-009 Project Reset read models and transport contracts
  Background:
    Given contracts are strict Zod schemas at the HTTP boundary
    And Jira remains the system of record while AgentBoard stores only collaboration state and pending publication metadata

  Rule: Public CollaborativeEdit reads are project-scoped and distinguish stored from read-through data
    Scenario: A public session read returns the stored control-plane view
      Given a session belongs to the requested project
      When an authorized client lists or gets the session
      Then the response contains canonical Jira identity, persisted revision/hash, status, workspace URL, active job id, and open question id
      And active job id is present only for queued or running jobs

    Scenario: Workspace detail reads current Jira and structured collaboration state
      Given an authorized client requests the session workspace
      When the service assembles detail
      Then it reads the current Jira snapshot through the provider boundary
      And returns current issue, conversation, proposal, failure, and metadata-only evidence
      And conversation and proposal evidence are bounded by the documented limits

    Scenario: A cross-project read cannot resolve a session
      Given a session id exists in project A
      When a read is performed with project B
      Then persistence returns no session/work item for that scope
      And the transport returns the project-scoped not-found/forbidden result

  Rule: Jira and repository contracts protect provider and customer boundaries
    Scenario: A Jira locator is resolved into a canonical identity
      Given a human locator without provider issue id
      When the Jira adapter returns a snapshot
      Then the persisted identity includes provider, site URL, project key, issue key, and issue id
      And the revision contains both provider revision and snapshot hash

    Scenario: A patch cannot become an unapproved artifact copy
      Given a Jira patch proposal
      When it is validated
      Then only summary, ADF/null description, labels, and numeric custom fields are allowed
      And an empty patch or unsupported field is rejected

    Scenario: Repository and Confluence context is metadata-only at persistence boundaries
      Given a runner claim includes repository identities and selected Confluence bodies
      When evidence or durable job payloads are validated
      Then repository evidence contains relative metadata only
      And local paths, source bodies, model credentials, and Confluence bodies are not accepted in persisted contracts

  Rule: Public project and error DTOs are canonical and secret-safe
    Scenario: An integration read exposes configuration status without credentials
      Given an integration has encrypted credentials
      When its public DTO is serialized
      Then it includes provider, config, enabled state, and `hasCredentials`
      And it does not include plaintext credentials

    Scenario: Adapter and core errors use distinct internal taxonomies
      Given a Jira adapter returns a typed provider/revision error or core returns a Product Reset error
      When the outbox or HTTP boundary handles it
      Then provider retryability and revision conflicts remain adapter/outbox concerns for retry or dead-letter processing
      And the HTTP boundary maps malformed input to 400, forbidden to 403, not-found to 404, and other Product Reset errors to 409

    Scenario: Known transport errors use the canonical envelope
      Given a route parser or Product Reset service raises a known error
      When the server maps it
      Then the response shape is `{ error: { code, message } }`
      And malformed input is 400 while forbidden, not-found, and conflict classes map to their documented status codes
      And `base_revision_conflict` and `jira_issue_mismatch` are normalized to the HTTP `jira_revision_conflict` code
