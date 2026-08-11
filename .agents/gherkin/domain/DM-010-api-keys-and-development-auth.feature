# Card: DM-010 — api-keys-and-development-auth
# Status: @implemented
# Evidence:
# - packages/core/src/auth.ts:1-113
# - packages/core/src/projects.ts:168-224
# - packages/core/migrations/001_init.sql:98-119
# - packages/server/src/http/auth.ts:19-97
# - packages/core/src/publicBarrel.test.ts:1-14

@implemented @mvp
Feature: DM-010 API keys, token lookup, and development authentication
  Background:
    Given the core auth module owns API-key creation and bearer-token lookup
    And PostgreSQL stores only the SHA-256 token digest, role, scope, and capabilities

  Rule: API keys expose plaintext only at creation and persist a digest
    @implemented
    Scenario: A valid API key is generated with role and project capabilities
      Given a non-empty key name, a database-valid role, an optional project scope, and capability strings
      When core creates the API key
      Then it generates an ab_ token with random bytes
      And it returns the plaintext token only in the creation result
      And the database row stores the SHA-256 digest rather than the plaintext
      And the database role check permits only admin, worker, or adapter

    @implemented
    Scenario: Bearer lookup parses the stored identity and capabilities
      Given a bearer token whose SHA-256 digest matches a persisted key
      When verifyToken looks up the digest
      Then it returns the key id, role, nullable organization/project scope, and string capabilities
      And non-string capability JSON values are omitted from the returned capability list

  Rule: Development authentication is a pre-persistence bootstrap fallback
    @implemented
    Scenario: The configured development token authenticates before a key is observed
      Given the API-key table has not yet been observed as non-empty
      And AGENTBOARD_DEV_TOKEN is configured
      When verifyToken receives that development token
      Then it returns the synthetic dev admin identity
      And it does not require a persisted API-key row

    @implemented
    Scenario: A persisted key observation disables the development fallback for the module lifetime
      Given verifyToken has observed at least one persisted API-key row
      When all persisted rows are later removed and the development token is presented
      Then the module does not restore the synthetic development identity
      And lookup remains database-only until the process/module is recreated

  Rule: Direct core callers retain an organization/project authorization seam
    @gap
    Scenario: Token scope data does not independently authorize a direct project read
      Given a token identity contains an organization and/or project scope
      When a direct core caller invokes project listing or Product Reset with another project identifier
      Then verifyToken returns the identity data
      But the project helpers and Product Reset project assertion do not perform an organization-membership authorization decision
      And HTTP route checks remain the current enforcement boundary
