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
# - .agents/gherkin/gaps/GAP-005-provider-runtime-hardening.feature:43-58

@implemented @boundary_simulated @mvp
Feature: RT-005 Confluence selected-page read-through

  Background:
    Given at most one enabled Confluence integration is selected for a project

  Rule: Selected Confluence pages are read-only, bounded, sequential, and ephemeral
    Scenario: A selected page becomes canonical read-through context
      Given a valid page id, site URL, credentials, version, and readable storage, plaintext, view, export_view, or Atlas body
      When the adapter performs its GET-only read
      Then it returns page id, version, canonical page URL, title, and text body
      And it performs no POST, PUT, DELETE, cache, or AgentBoard document write

    @boundary_simulated
    Scenario: Storage HTML and entities are converted to bounded text
      Given the selected page contains storage HTML with headings, paragraphs, lists, breaks, tags, and entities
      When the adapter canonicalizes the storage body
      Then it emits markdown-like text with decoded entities and no provider envelope
      And a body over 250000 characters is rejected rather than truncated

    @boundary_simulated
    Scenario: View and export representations are fallback read formats
      Given storage and plaintext bodies are absent and view or export_view contains a readable value
      When the adapter selects the page body
      Then it converts the first available view or export_view representation to text
      And it does not perform a write or retain a page cache

    @boundary_simulated
    Scenario: Atlas document JSON is flattened or rejected as invalid
      Given storage, plaintext, view, and export_view are absent and atlas_doc_format contains a JSON document
      When the adapter canonicalizes the body
      Then readable Atlas text is flattened into the result
      And malformed Atlas JSON returns an invalid ConfluenceReadError

    Scenario: Duplicate, excessive, or oversized selections are rejected
      Given a selection repeats a page id, contains more than 100 pages, or a page body exceeds 250000 characters
      When selected pages are read sequentially
      Then the operation returns an invalid read error before accepting the selection

    @gap @boundary_simulated
    Scenario: Trimmed duplicate page ids can currently bypass the raw duplicate check
      Given one selected page id is `page-1` and another is ` page-1 `
      When `readConfluencePages` checks duplicates before `readConfluencePage` trims ids
      Then the current raw Set check treats them as distinct
      And the adapter can issue two reads for the same trimmed page id
      And canonical duplicate detection remains an observed hardening seam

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

    @gap @boundary_simulated
    Scenario: Response page URL comparison currently checks origin rather than page path
      Given the configured page URL and response webui URL share an origin but identify different page paths
      When the adapter compares the configured and returned page URLs
      Then the current `assertSamePageUrl` check accepts the same-origin path difference
      And response page id validation still applies
      And exact page-path identity remains an observed hardening seam

    @boundary_simulated
    Scenario: Page id and title bounds are applied during canonicalization
      Given a page id is blank or longer than 255 characters, or a response title exceeds 1000 characters
      When the adapter validates or normalizes the page
      Then invalid page ids are rejected
      And a valid oversized title is capped at 1000 characters while a missing title falls back to page id
