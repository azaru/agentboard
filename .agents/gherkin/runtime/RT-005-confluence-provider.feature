# Card: RT-005 — confluence-provider

# Status: @implemented
# Read-only context; provider HTTP cases are boundary simulations
# and no Confluence write path exists.

# Actor/capability
# Product Reset context reader for a selected project Confluence integration.

# Evidence:
# - packages/adapter-confluence/src/productReset.ts:13-14,63-186,192-220,222-337
# - packages/adapter-confluence/src/client.ts:30-62
# - packages/adapter-confluence/src/productReset.test.ts:20-193
# - packages/server/src/http/productResetServiceImpl.ts:118-143
# - packages/contracts/src/product-reset/agent-jobs.ts:109-131

@implemented @boundary_simulated @mvp
Feature: RT-005 Confluence selected-page read-through

  Background:
    Given at most one enabled Confluence integration is selected for a project

  Rule: Selected Confluence pages are read-only, bounded, sequential, and ephemeral
    Scenario: A selected page becomes canonical read-through context
      Given a valid page id, site URL, credentials, version, and readable storage/Atlas/plaintext body
      When the adapter performs its GET-only read
      Then it returns page id, version, canonical page URL, title, and text body
      And it performs no POST, PUT, DELETE, cache, or AgentBoard document write

    Scenario: Duplicate, excessive, or oversized selections are rejected
      Given a selection repeats a page id, contains more than 100 pages, or a page body exceeds 250000 characters
      When selected pages are read sequentially
      Then the operation returns an invalid read error before accepting the selection

  Rule: Confluence provider failures have stable categories and do not leak secrets
    Scenario: Not found, forbidden, retryable, invalid, or network responses are classified
      Given Confluence returns 404, 401/403, 408/425/429/5xx, another HTTP status, malformed JSON, or a network failure
      When the page read completes
      Then the result is respectively not_found, forbidden, retryable, invalid, or retryable
      And response bodies and credential-bearing provider errors are not returned
      And these ConfluenceReadError categories remain adapter-local rather than a uniform HTTP taxonomy
      And server composition catches provider read failures and surfaces a generic Product Reset conflict

  Rule: Site and page identity are checked before context is delivered
    Scenario: A page URL outside the configured site is rejected before HTTP
      Given a selected page URL belongs to another origin
      When the page is read
      Then the adapter returns forbidden without a provider request

    Scenario: A response with another page id or invalid version is rejected
      Given the response id does not equal the selected page id or the version is absent/non-integer
      When the adapter canonicalizes the response
      Then the context is rejected as invalid
