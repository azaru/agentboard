# Card: DM-010 — api-keys-and-development-auth
# Status: @implemented
# Evidence:
# - packages/core/src/auth.ts:1-113
# - packages/core/src/projects.ts:168-224
# - packages/core/migrations/001_init.sql:50-62,98-119
# - packages/server/src/http/auth.ts:19-97
# - packages/core/src/publicBarrel.test.ts:1-13
# - packages/server/src/create-key.ts:1-44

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

  @operator_only @boundary_simulated
  Rule: The create-key CLI is an operator security boundary
    Scenario: Required CLI arguments are enforced before pool creation
      Given create-key argv omits `--name` or `--role`
      When the CLI parses and validates its arguments
      Then it writes the usage line to stderr and exits with status 1
      And it does not create a database pool

    Scenario: Unknown CLI flags are ignored and the last recognized value wins
      Given create-key argv contains an unknown flag and repeats `--name` or `--role`
      When `parseArgs` scans the arguments
      Then the unknown flag is ignored
      And the last supplied value for each recognized option is retained

    Scenario: Capabilities CSV is trimmed and forwarded with role and project
      Given argv contains `--role worker`, `--project project-1` and `--capabilities clarify, ,implement`
      When the CLI builds the `createApiKey` call
      Then it passes role `worker`, project `project-1` and capabilities `['clarify', 'implement']`
      And empty capability entries are omitted

    Scenario: The CLI closes its pool and prints only the one-time plaintext token
      Given required arguments are valid and `createApiKey` resolves `{ id, token }`
      When the CLI completes the database operation
      Then it awaits `pool.end()` from the `finally` block
      And stdout contains the raw plaintext token only, not its hash or a JSON envelope

  Rule: Direct core callers retain an organization/project authorization seam
    @gap
    Scenario: Token scope data does not independently authorize a direct project read
      Given a token identity contains an organization and/or project scope
      When a direct core caller invokes project listing or Product Reset with another project identifier
      Then verifyToken returns the identity data
      But the project helpers and Product Reset project assertion do not perform an organization-membership authorization decision
      And HTTP route checks remain the current enforcement boundary

  @gap
  Rule: The API-key table keeps organization and project references independently
    @gap
    Scenario: API-key organization and project foreign keys do not enforce the same-org invariant
      Given an API key row has nullable organization_id and project_id columns
      When PostgreSQL validates the row
      Then each identifier is checked against its own organizations or projects table
      But the baseline has no compound foreign key proving that the project belongs to the organization
      And direct core authorization remains responsible for the missing relationship policy
