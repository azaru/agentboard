# Card: GAP-007 — jira-data-safety
# Status: @gap
# Evidence:
# - packages/contracts/src/product-reset/jira.ts:106-122
# - packages/adapter-jira/src/productReset.ts:162-209,458-469,496-525,549-561
# - packages/adapter-jira/src/productReset.test.ts:137-150,197-224,226-300
# - packages/server/src/productResetOutbox.ts:104-123,163-179
# - packages/server/src/app.ts:55-72
# - packages/core/src/product-reset/domain/transitions.ts:145-184
# - packages/server/src/http/productResetServiceImpl.ts:57-84

@gap @future @phase_2
Feature: GAP-007 Jira data, URL, and error safety
  Background:
    Given Jira is the only approved external artifact
    And Jira read, patch, link, and error boundaries must not widen data or URL egress

  Rule: A syntactically non-empty no-op patch must not produce an empty Jira PUT
    @gap
    Scenario: An empty customFields object currently reaches the adapter PUT path
      Given a patch contains customFields with an empty object and no other field
      When the adapter validates and applies it against the expected revision
      Then the patch schema accepts it because the top-level patch is non-empty
      And jiraPatchFields creates an empty fields object for the PUT
      And no-op handling is not a separate typed outcome

    @future
    Scenario: A no-op custom-field patch is rejected before a remote write
      Given a patch changes no Jira field
      When the canonical patch boundary validates it
      Then it should return a typed no-op validation error
      And it should not issue a PUT

  Rule: Provider errors and redaction must not leak token-shaped values
    @gap
    Scenario: A free-form token assignment is not covered by the current redaction pattern
      Given an error message contains token= followed by a secret value
      When the outbox sanitizer stores the known error message
      Then the current pattern does not guarantee replacement for that generic token key
      And only recognized provider/error classes are retained before truncation

    @gap
    Scenario: Free-form collaboration strings have no universal sanitizer
      Given a question, proposal rationale, or failure reason contains a credential-like value
      When the value is persisted in conversation or session metadata
      Then it is not proven to be sanitized by the structured DTO schemas
      And outbox redaction does not retroactively sanitize arbitrary persisted free-form fields

    @gap @privacy
    Scenario: The global internal error boundary leaks an unexpected exception message
      Given a route handler throws an error containing provider or credential detail
      When the global HTTP error handler serializes the failure
      Then the `internal_error` response contains the raw `error.message`
      And a future privacy boundary should replace it with a safe generic message

  Rule: URLs must have one safe canonical policy across UI, outbox, and provider adapters
    @gap
    Scenario: Current URL boundaries disagree about credentials, query, fragment, and host
      Given the server composition accepts an HTTP(S) workspace base and the outbox accepts any HTTP(S) workspace URL
      When the Jira adapter receives a URL containing userinfo, query, fragment, or an unapproved host
      Then the current adapter protocol check alone does not reject every unsafe form
      And runner config validation is stricter than the provider/outbox boundary

    @future
    Scenario: A workspace URL is normalized and allowlisted before any provider mutation
      Given a generated or supplied workspace URL
      When UI, outbox, and provider adapter validate it
      Then they require the configured canonical origin without userinfo, query, or fragment
      And every rejected URL produces a safe typed validation error
