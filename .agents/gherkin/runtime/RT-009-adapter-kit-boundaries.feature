# Card: RT-009 — adapter-kit-boundaries

# Status: @implemented
# These are small provider-boundary helpers.  Unit tests exercise pure
# behavior; the extra-header override and permissive URL normalization are
# observed seams, not security hardening guarantees.

# Actor/capability
# Jira and Confluence adapters normalize credentials and construct provider
# authentication headers through the shared adapter-kit boundary.

# Evidence:
# - packages/adapter-kit/src/index.ts:1-49
# - packages/adapter-kit/src/index.test.ts:1-34
# - packages/adapter-jira/src/productReset.ts:96-108,333-355
# - packages/adapter-confluence/src/client.ts:30-62

@implemented @boundary_simulated @mvp
Feature: RT-009 Shared adapter-kit credential, URL, and error boundaries

  Background:
    Given a provider adapter calls the shared adapter-kit helper with untrusted credential or URL input

  Rule: credentialString returns only trimmed non-empty strings
    Scenario: A usable credential string is normalized
      Given a credential object contains a string with surrounding whitespace
      When `credentialString` reads the requested key
      Then it returns the trimmed string
      And it does not return the original whitespace

    Scenario: Missing, blank, or non-string credentials are unavailable
      Given a credential key is absent, blank, null, or a non-string value
      When `credentialString` reads the requested key
      Then it returns undefined
      And the consuming adapter can raise its own ValidationError for required credentials

  Rule: normalizeAtlassianBaseUrl distinguishes cloud origins and self-hosted paths
    Scenario: An Atlassian cloud URL is reduced to its origin
      Given a URL on a hostname ending in `.atlassian.net` contains Jira or Confluence paths and trailing slashes
      When `normalizeAtlassianBaseUrl` parses it
      Then it returns only the URL origin
      And it removes the cloud path and trailing slash

    Scenario: A self-hosted Atlassian URL retains its path and trims trailing slashes
      Given a valid non-cloud HTTP(S) URL contains a deployment path and trailing slashes
      When `normalizeAtlassianBaseUrl` parses it
      Then it returns the origin plus pathname without trailing slashes
      And it does not collapse the self-hosted deployment path

    @boundary_simulated
    Scenario: Edge URL input is normalized permissively rather than rejected by the helper
      Given a URL contains query, fragment, userinfo, or an invalid raw URL string
      When `normalizeAtlassianBaseUrl` is called
      Then URL parsing drops query, fragment, and userinfo from the returned origin/path when parsing succeeds
      And an invalid raw value is returned with trailing slashes removed
      And strict provider URL validation remains the responsibility of the consuming adapter

  Rule: Basic authentication and JSON headers expose an explicit override seam
    Scenario: Basic authentication headers use the supplied username and secret
      Given an adapter has an email or username and provider token
      When `basicAuthHeader` and `basicJsonHeaders` are called
      Then the Authorization value is the Base64 Basic credential
      And Accept defaults to application/json

    @boundary_simulated
    Scenario: Extra headers can override the shared Authorization and Accept defaults
      Given the adapter supplies extraHeaders containing Authorization or Accept
      When `basicJsonHeaders` merges the headers
      Then the extra values win over the generated defaults
      And this current override seam is not an allowlist or credential-safety guarantee

  Rule: Adapter-kit error classes remain distinct from HTTP serialization
    Scenario: ValidationError and ConflictError preserve their adapter-local names
      Given an adapter detects malformed credentials or a provider revision conflict
      When it constructs ValidationError or ConflictError
      Then the error name is respectively ValidationError or ConflictError
      And ValidationError retains its errors array while ConflictError carries its message
      And the server may map these internal errors separately at its HTTP boundary
