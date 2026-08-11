# Card: DM-002 — project-and-integration-policy
# Status: @implemented
# Evidence:
# - packages/core/src/projects.ts:13-29,114-165,209-419
# - packages/core/src/application/projectProvisioning.ts:26-43
# - packages/core/src/credentials.ts:10-58
# - packages/server/src/http/routes/projects.ts:34-49
# - packages/server/src/http/routes/projectIntegrations.ts:35-95
# - packages/server/src/http/productResetServiceImpl.ts:57-167
# - packages/contracts/src/wire/projectAdmin.ts:6-56
# - packages/core/src/core.integration.test.ts:25-58
# - packages/server/src/http/routes/projectIntegrations.test.ts:51-117

@implemented @mvp
Feature: DM-002 Canonical projects and encrypted project integrations
  Background:
    Given the default organization exists
    And project and integration persistence uses the canonical PostgreSQL tables

  Rule: Project provisioning is canonical and atomic
    Scenario: An admin provisions a project and integrations
      Given a non-empty project name and optional slug and integration settings
      When `createProjectWithIntegrations` runs
      Then the name is trimmed and the slug is normalized
      And the project is created in the default organization when no organization is supplied
      And all requested integrations are created in the same transaction
      And no legacy workflow side effects or legacy tables are created

    Scenario: Duplicate project or integration settings are rejected
      Given a project or project/provider/name tuple already exists
      When the client creates the duplicate
      Then core raises a validation error
      And the HTTP boundary maps it to a validation failure rather than creating a second row

    Scenario: An integration provisioning failure rolls back the project
      Given a new project and a sequence of integration settings
      When one integration cannot be persisted
      Then the transaction rolls back the project and every earlier integration

  Rule: Integration credentials are encrypted and never returned as secrets
    Scenario: Credentials are stored with AES-256-GCM
      Given a valid 32-byte `AGENTBOARD_CREDENTIALS_KEY`
      When an integration is created with credentials
      Then ciphertext, IV, and authentication tag are persisted
      And the public DTO exposes only `hasCredentials` and optional `credentialsRef`
      And the plaintext credential values are absent from the DTO

    Scenario: Integration credentials can be retained or cleared explicitly
      Given an existing integration with encrypted credentials
      When an update omits `credentials`, or supplies `credentials: null`
      Then omission retains the encrypted material
      And null clears ciphertext, IV, and tag

  Rule: Enabled provider selection is project-specific and unambiguous
    Scenario: One enabled Jira integration matches a normalized site
      Given one enabled Jira integration whose configured site or credential base URL matches the locator
      When the Product Reset Jira reader resolves the integration
      Then it selects that integration and reads the Jira snapshot through the adapter

    Scenario: Missing or ambiguous provider configuration is not success
      Given no matching enabled Jira integration, multiple matching integrations, missing provider credentials, or multiple enabled Confluence integrations
      When Product Reset assembles provider access
      Then selection and credential policy returns not-found, conflict, or forbidden according to the failure
      And adapter-specific provider read failures are caught by server composition and surfaced as a generic Product Reset conflict
      And it does not report a successful external effect

    Scenario: GitHub routing uses a canonical repository identity
      Given enabled GitHub integrations and a locator by `owner/name` or `fullName`
      When the GitHub adapter resolves the repository
      Then the selected integration is unambiguous case-insensitively
      And persistence receives the adapter-returned repository identity

  Rule: Credential resolution and provider failures have explicit current boundaries
    @gap
    Scenario: An encrypted credential or credential reference can fail during provider composition
      Given an integration has malformed encrypted columns, an unavailable decryption key, or only credentialsRef
      When core or server composition resolves provider credentials
      Then decryption can raise a raw credential/crypto failure or credentialsRef remains unresolved
      And the provider operation does not become a successful external effect
      And the public integration DTO still exposes status rather than plaintext credentials

    @implemented
    Scenario: Adapter and composition error taxonomies are not uniform
      Given a provider identity mismatch, malformed provider JSON, or a provider HTTP failure
      When the adapter and server composition handle the failure
      Then identity/HTTP failures can use a provider-specific adapter error
      And malformed or incomplete payloads can use adapter-kit ValidationError
      And the HTTP composition may normalize either into a generic Product Reset conflict
