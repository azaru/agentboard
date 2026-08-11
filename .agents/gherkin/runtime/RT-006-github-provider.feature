# Card: RT-006 — github-provider

# Status: @implemented
# Identity-only MVP; catalog/discovery, Enterprise, and pull-request operations
# are absent and tagged at their Rule.

# Actor/capability
# project administrator registers a repository; runner uses the canonical
# identity to verify a local clone.

# Evidence:
# - packages/adapter-github-prs/src/productReset.ts:39-80,93-155,167-271
# - packages/adapter-github-prs/src/productReset.test.ts:22-187
# - packages/core/src/product-reset/application/productResetService.ts:177-202,450-454
# - packages/server/src/http/productResetServiceImpl.ts:151-169
# - packages/server/src/http/routes/projectIntegrations.test.ts:109-118
# - packages/api-client/src/client.test.ts:36

@implemented @boundary_simulated @mvp
Feature: RT-006 GitHub repository identity and integration selection

  Background:
    Given an enabled GitHub integration is configured for the project

  Rule: GitHub identity is read from the provider metadata endpoint only
    Scenario: A valid human locator becomes canonical repository identity
      Given a locator for owner "acme" and repository "payments"
      When the adapter performs GET https://api.github.com/repos/acme/payments
      Then it returns provider id, owner, name, fullName, official web URL, and default branch
      And it does not read contents or send a request body

    Scenario: Provider casing is accepted but provider identity is authoritative
      Given the locator uses mixed-case owner/name and the provider returns canonical casing and id
      When the repository is read
      Then the result uses provider casing and provider repository id

  Rule: Integration selection is project-scoped and ambiguity is not success
    Scenario: One matching enabled integration registers a repository
      Given one enabled GitHub integration matches the requested configured repository
      When the project registers the repository
      Then the canonical provider identity and integration id are persisted

    Scenario: Missing, ambiguous, or credential-less integration fails safely
      Given no enabled integration, multiple matching integrations, or unavailable credentials
      When repository registration is requested
      Then it returns not_found, conflict, or forbidden and does not persist a fake identity

    Scenario: A non-GitHub locator fails contract validation
      Given a repository locator whose provider is not `github`
      When the API route parses the request
      Then it returns HTTP 400 `bad_request`
      And it does not invoke integration selection or persist a repository identity

  Rule: GitHub provider errors have stable retry taxonomy and safe messages
    Scenario: GitHub metadata status determines the provider outcome
      Given GitHub returns 404, 401/403, 429/5xx, another HTTP status, malformed JSON, or a network failure
      When the identity read completes
      Then the adapter returns not_found, forbidden, retryable, invalid, invalid, or retryable respectively
      And it does not expose response bodies or the bearer token

  @gap @future
  Rule: Catalog, Enterprise and PR operations are deliberately absent from this runtime card
    Scenario: Discovery and catalog routes are requested
      Given a client requests the integration discovery or catalog endpoints
      When the server resolves routes
      Then it returns 404 because the identity-only MVP has no such operation
