# Card: RT-006 — github-provider

# Status: @implemented
# Identity-only MVP; catalog/discovery, Enterprise, and pull-request operations
# are not exported by this surface and are tagged at their Rule.

# Actor/capability
# project administrator registers a repository; runner uses the canonical
# identity to verify a local clone.

# Evidence:
# - packages/adapter-github-prs/src/productReset.ts:1-7,39-80,93-155,167-285
# - packages/adapter-github-prs/src/index.ts:1-6
# - packages/adapter-github-prs/src/productReset.test.ts:22-187
# - packages/core/src/product-reset/application/productResetService.ts:177-202,450-454
# - packages/server/src/http/productResetServiceImpl.ts:151-169
# - packages/server/src/http/routes/projectIntegrations.test.ts:109-118
# - packages/api-client/src/client.test.ts:36
# - packages/adapter-github-prs/src/client.ts:1-8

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

    Scenario: A tokenless public metadata read uses the canonical GitHub API
      Given the credentials object contains no token and the repository metadata is publicly readable
      When the adapter reads the repository identity
      Then it sends the GitHub Accept and User-Agent headers without an Authorization header
      And it returns the same canonical identity-only DTO

    @boundary_simulated
    Scenario: GitHub API base URL precedence is strict and Enterprise is outside this surface
      Given credentials contain apiBaseUrl and baseUrl values, or contain a GitHub Enterprise URL
      When the adapter resolves its API base
      Then a defined apiBaseUrl wins over baseUrl
      And only the supported HTTPS github.com/api.github.com origins normalize to api.github.com
      And an Enterprise host, path, query, credentials, or unsupported protocol returns ValidationError before HTTP

  Rule: Integration selection is project-scoped and ambiguity is not success
    Scenario: One matching enabled integration registers a repository
      Given one enabled GitHub integration matches the requested configured repository
      When the project registers the repository
      Then the canonical provider identity and integration id are persisted

    Scenario: Missing, ambiguous, or credential-less integration fails safely
      Given no enabled integration, multiple matching integrations, or unavailable credentials
      When repository registration is requested
      Then it returns not_found, conflict, or forbidden and does not persist a fake identity
      And when a selected integration's provider read fails, server composition collapses that read failure to generic Product Reset conflict

    Scenario: A non-GitHub locator fails contract validation
      Given a repository locator whose provider is not `github`
      When the API route parses the request
      Then it returns HTTP 400 `bad_request`
      And it does not invoke integration selection or persist a repository identity

  Rule: GitHub provider errors have an adapter-local retry taxonomy and safe messages
    Scenario: GitHub metadata status determines the provider outcome
      Given GitHub returns 404, 401/403, 429/5xx, another HTTP status, malformed JSON, or a network failure
      When the identity read completes
      Then provider HTTP statuses return GitHubRepositoryError with not_found, forbidden, retryable, or invalid status/retryability classification
      And malformed JSON, incomplete payloads, and identity mismatches can surface adapter-kit ValidationError instead
      And server composition normalizes either adapter failure to the documented consumer-facing Product Reset conflict
      And neither path exposes response bodies or the bearer token

  @gap @future
  Rule: Catalog, Enterprise, and PR operations are outside the exported identity-only surface
    Scenario: A consumer requires repository catalog or PR operations
      Given the adapter exports `readGitHubRepositoryIdentity` only
      When a consumer composes a catalog, Enterprise, or pull-request operation
      Then the current adapter surface exposes no such operation
      And this card makes no claim about an unexported HTTP route
      And Enterprise provider support and catalog or PR operations remain outside the identity-only MVP
