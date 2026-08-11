# Card: RT-004 — jira-provider

# Status: @implemented
# HTTP provider tests use fetch mocks and Jira remains the only
# approved artifact while the outbox is the durable writer.

# Actor/capability
# Product Reset context reader, approval publisher, and standalone Jira outbox
# worker.

# Evidence:
# - packages/adapter-jira/src/productReset.ts:62-209,211-237,245-255,395-529,549-561
# - packages/adapter-jira/src/productReset.test.ts:47-301
# - packages/core/src/product-reset/infra/pg/outboxJobs.ts:142-355
# - packages/server/src/productResetOutbox.ts:148-347
# - packages/server/src/productResetOutbox.test.ts:103-217
# - packages/server/src/productResetWalkingSkeleton.integration.test.ts:608-654
# - packages/contracts/src/product-reset/jira.ts:19-23,106-122
# - .agents/gherkin/domain/DM-006-jira-publication-outbox.feature:65-70

@implemented @boundary_simulated @mvp
Feature: RT-004 Jira read, workspace link, patch, conflict, and outbox provider runtime

  Background:
    Given Jira is configured as an enabled project integration with valid baseUrl, email, and apiToken

  Rule: Jira reads produce a canonical identity, fields, revision, and deterministic hash
    Scenario: A valid Jira issue is read through the adapter
      Given the configured base matches the locator before HTTP and the response payload validates the requested project key, issue key, and optional issue id
      When the adapter performs GET /rest/api/3/issue/{key}?fields=*all
      Then it normalizes the Atlassian base URL
      And returns canonical ADF description, sorted-independent labels, JSON custom fields, revision, and hash

    Scenario: Jira locator/site drift, malformed JSON, incomplete fields, or missing credentials is observed safely
      Given the configured base URL differs from the locator site, or the response payload has a different project key, issue key/id, invalid JSON, or incomplete fields
      When the read is attempted
      Then the adapter returns its ValidationError for malformed/mismatched input or JiraProviderError with action/status/retryable for provider/network failures
      And it does not expose the response body
      And these adapter classes are not the same as the HTTP Product Reset error classes
      And the HTTP Product Reset composition collapses adapter read failures to generic Product Reset conflict before serialization

  Rule: Workspace publication is one stable remote link and never a Jira comment
    Scenario: A workspace link is upserted idempotently
      Given a valid Jira identity and an HTTP(S) workspace URL
      When the outbox worker calls the link operation
      Then the adapter rereads the issue, POSTs one remote link with a stable session-derived globalId, and returns the link
      And the request does not use the Jira comment endpoint

    Scenario: Link credentials, site, URL, or provider response is invalid
      Given the workspace URL is non-HTTP(S), the site mismatches, credentials are absent, or Jira returns a failure
      When the link operation runs
      Then no successful outbox effect is recorded

  Rule: Jira patches use optimistic revision checks and replay-safe semantics
    Scenario: An allowed patch is applied and reread
      Given the current Jira revision and hash equal the proposal base revision
      When the patch contains only summary, description, labels, or JSON values under customfield_N keys
      Then the adapter PUTs the allowed fields, rereads Jira, and returns the authoritative new snapshot

    Scenario: A drifted patch is already applied
      Given the current revision differs from the proposal base but every requested value is already present
      When the outbox retries the patch
      Then the adapter returns already_applied without another PUT

    Scenario: A drifted patch would overwrite a changed Jira issue
      Given the current revision differs and at least one requested value is not present
      When the patch is attempted
      Then a typed Jira revision conflict is returned and no PUT occurs

  Rule: Durable Jira effects are leased, idempotent, retried, and fenced
    Scenario: A Jira update is applied before the outbox acknowledgement
      Given an outbox update has a unique project/kind/idempotency key and a valid lease fence
      When Jira returns its post-update snapshot
      Then completePublish records the revision/hash before the outbox row is acknowledged

    Scenario: Provider outage, non-retryable conflict, missing credentials, or stale fence is handled
      Given Jira returns network/429/5xx, a 4xx conflict, credentials are absent, or the acknowledgement fence is stale
      When the worker processes the effect
      Then retryable provider failures return to failed with delay, non-retryable failures dead-letter, and stale acknowledgements do not mutate the session

  @gap
  Rule: Nested empty custom fields expose an observed no-op write seam
    @boundary_simulated
    Scenario: An empty customFields object reaches the Jira patch adapter
      Given the patch object has customFields but no entries and its top-level schema object is non-empty
      When `applyJiraIssuePatch` builds the provider fields
      Then the current implementation can send a PUT with an empty fields object
      And its vacuous already-applied comparison can report applied without a requested field
      And this is an observed gap requiring explicit no-op rejection rather than an implemented no-op guarantee

  @boundary_simulated
  Rule: Provider and HTTP error taxonomies remain separate at the composition boundary
    Scenario: Jira provider and result failures are normalized without response bodies
      Given a JiraProviderError, ValidationError, revision conflict, or result validation failure reaches server composition
      When the Product Reset HTTP or outbox boundary handles the error
      Then the adapter keeps its action/status/retryable or validation classification internally
      And the server or outbox maps it to its documented consumer-facing conflict, retry, or dead-letter outcome
      And arbitrary provider response bodies are not copied into the public result

    @gap @boundary_simulated
    Scenario: Bare token redaction is not covered by the current outbox sanitizer
      Given a known outbox error message contains `token=secret-value` rather than `apiToken=secret-value`
      When `sanitizeMessage` stores last_error
      Then the current regex can retain the bare token value while capping the message at 500 characters
      And this limitation is an observed security gap rather than a redaction guarantee
