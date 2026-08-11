# Card: DM-006 — jira-publication-outbox
# Status: @implemented
# Evidence:
# - packages/core/src/product-reset/infra/pg/outboxJobs.ts:131-194,208-355
# - packages/server/src/productResetOutbox.ts:97-179,232-349
# - packages/core/src/product-reset/application/useCases.ts:878-1111
# - packages/core/src/product-reset/infra/pg/collaborativeEditUnitOfWork.ts:511-554
# - packages/server/src/productResetOutbox.test.ts:103-217
# - packages/server/src/productResetWalkingSkeleton.integration.test.ts:333-358,583-655
# - packages/core/src/product-reset/infra/pg/productResetPersistence.integration.test.ts:413-652

@implemented @mvp
Feature: DM-006 Durable and fenced Jira publication effects
  Background:
    Given Product Reset outbox processing is limited to `jira_workspace_link` and `jira_issue_update`
    And each claimed outbox row has a worker, expiry, and fencing token

  Rule: Workspace links are idempotent external effects
    Scenario: A workspace link is delivered once
      Given a valid Jira workspace-link payload and enabled Jira credentials
      When the outbox worker processes the row
      Then it upserts the stable workspace link
      And acknowledges the same outbox row with the current fence
      And it does not create a Jira comment or mutate the CollaborativeEdit status

    Scenario: Invalid workspace-link delivery is not success
      Given a workspace-link row has missing integration, missing credentials, invalid identity, or an expired fence
      When the worker processes it
      Then the row is not marked succeeded
      And the failure is retried or dead-lettered according to retryability

  Rule: Jira updates carry expected revision and patch
    Scenario: A provider applies a Jira patch
      Given a Jira update row containing canonical identity, allowed patch, and expected base revision/hash
      When the worker calls the Jira adapter
      Then the adapter receives exactly that expected revision and patch
      And the returned snapshot revision/hash is treated as authoritative

    Scenario: A retryable provider outage leaves publication retryable
      Given the Jira provider returns a retryable provider error
      When the worker marks the outbox delivery failed
      Then the row becomes retryable
      And the CollaborativeEdit session is not failed before dead-lettering

    Scenario: A non-retryable provider conflict dead-letters publication
      Given the Jira provider returns a non-retryable conflict or attempts are exhausted
      When the worker records the delivery failure
      Then the row becomes `dead_letter`
      And the associated publication is marked failed while retaining its patch and publication ownership

  Rule: Completion precedes acknowledgement and is replay-safe
    Scenario: Successful publication clears temporary proposal state
      Given the Jira adapter returns `applied` or `already_applied` with revision/hash `R2`
      When the worker completes the publication
      Then the session is completed before the outbox row is acknowledged
      And pending patch, proposal, and active publication fields are cleared
      And the last published approval and Jira work-item revision are recorded as `R2`

    Scenario: A lost acknowledgement is recovered exactly once
      Given Jira was applied but the first outbox acknowledgement lost its fence
      When the row expires and another worker reclaims it
      Then the provider replay is recognized as `already_applied`
      And the same outbox id is eventually marked succeeded
      And the external Jira mutation count remains one

    Scenario: Outbox error messages are redacted
      Given an external error contains authorization, password, token, secret, credential, or body values
      When the worker stores `last_error`
      Then sensitive values are replaced with `[redacted]`
      And the persisted message is capped at 500 characters

  Rule: Canonical outbox ownership is stronger than the raw SQL conflict seam
    @gap
    Scenario: A raw outbox idempotency collision returns the existing row without payload comparison
      Given an outbox key already exists for a project and kind
      When a deep raw enqueue supplies a different subject or payload
      Then ON CONFLICT returns the existing row
      And the raw helper does not compare the requested payload
      And the canonical CollaborativeEdit unit of work remains the path that checks ownership
