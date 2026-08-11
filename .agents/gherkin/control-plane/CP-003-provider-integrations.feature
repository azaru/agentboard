# Card: CP-003 — Jira, Confluence and GitHub integration setup
# Status: @implemented
# Evidence:
# - packages/web/src/screens/SetupScreen.tsx:14-71
# - packages/web/src/screens/setup/ProviderFields.tsx:14-166
# - packages/web/src/screens/setup/IntegrationForm.tsx:37-118
# - packages/web/src/screens/setup/IntegrationPanel.tsx:11-137
# - packages/web/src/view-models/providerSetup.ts:3-151
# - packages/web/src/view-models/providerSetup.test.ts:9-113
# - packages/api-client/src/resources/integrations.ts:13-65
# - packages/contracts/src/wire/projectAdmin.ts:16-47
# - packages/core/src/projects.ts:285-347
# - packages/server/src/http/routes/projectIntegrations.test.ts:51-117
@implemented @integrations @credentials @mvp
Feature: CP-003 Jira, Confluence and GitHub integration setup
  As an AgentBoard administrator
  I want to connect the providers used by a project
  So that the customer-owned runner can prepare trusted Product Reset context

  Background:
    Given the administrator is on a project's Setup screen
    And provider requests use the same-origin authenticated API

  Rule: Integration setup keeps provider credentials ephemeral and redacted

    Scenario: Provider credentials are submitted
      Given the selected provider form contains valid credentials
      When the administrator submits the form
      Then the credentials are sent only in the create request
      And the secret field for that provider is cleared in the browser after the request
      And the success copy says credentials are encrypted server-side and will not be shown again

    Scenario: Provider creation fails
      Given the provider create request returns an API error
      When the request finishes
      Then the Setup screen shows the API message
      And the provider secret is cleared
      And the form remains available for a new attempt

    Scenario: A provider response is rendered
      Given the API returns a strict `ProjectIntegration` with `hasCredentials`
      When the integration card renders
      Then it shows credential availability only
      And it does not render the credential value

  Rule: Jira setup builds the canonical provider payload

    Scenario: Jira credentials and project configuration are valid
      Given Jira site URL, account email, API token and project key are non-empty
      When the Jira payload builder runs
      Then it returns `provider: jira`
      And `config` contains `siteUrl` and `projectKey`
      And `credentials` contains `baseUrl`, `email` and `apiToken`

    Scenario: A required Jira field is missing
      Given the Jira site URL is blank
      When the Jira payload builder runs
      Then it raises `Jira site URL is required`
      And no provider request is made

  Rule: Confluence setup selects read-through pages

    Scenario: Numeric IDs and page URLs are entered
      Given the administrator enters one numeric page ID and one HTTPS `/pages/<id>` URL
      When the Confluence payload builder runs
      Then it emits `readThroughPages` with page IDs and optional page URLs
      And it keeps the provider body outside the browser contract

    Scenario: Duplicate page IDs are entered
      Given the same page ID appears as both an ID and a URL
      When selections are parsed
      Then the page ID occurs once in `readThroughPages`

    Scenario: A Confluence entry is not readable through
      Given a page entry is HTTP or lacks `/pages/<numeric-id>`
      When selections are parsed
      Then the local builder rejects it with the HTTPS/path validation message

    Scenario: No Confluence page is selected
      Given the page selection textarea is empty
      When the payload builder runs
      Then it raises `At least one Confluence page URL or page ID is required`

  Rule: GitHub setup stores account access and leaves repository identity separate

    Scenario: A GitHub token is provided without an API base URL
      Given a non-empty GitHub token and no optional API base URL
      When the GitHub payload builder runs
      Then it returns `provider: github_prs`, `config: {}` and `credentials.token`

    Scenario: The GitHub token is missing
      Given the token is empty
      When the GitHub payload builder runs
      Then it raises `GitHub token is required`

  Rule: Existing integrations can be enabled or disabled

    Scenario: An enabled integration is disabled
      Given an integration card has `enabled: true`
      When the administrator presses `Disable`
      Then the client sends `PATCH /v1/projects/:projectId/integrations/:integrationId` with `{ enabled: false }`
      And Setup refreshes after a successful response

    Scenario: A disabled integration is enabled
      Given an integration card has `enabled: false`
      When the administrator presses `Enable`
      Then the client sends `PATCH /v1/projects/:projectId/integrations/:integrationId` with `{ enabled: true }`
      And the success notice says the integration was enabled and Setup refreshes

    Scenario: A toggle request fails
      Given the integration PATCH returns an API error
      When the toggle finishes
      Then the screen shows the error message
      And the toggle becomes available again

  @boundary_simulated
  Rule: Integration PATCH preserves omission and honors explicit nulls

    Scenario: A credentials reference is retained or cleared explicitly
      Given an existing integration has `credentialsRef: "secret://provider"`
      When an authorized client sends `PATCH /v1/projects/:projectId/integrations/:integrationId` without `credentialsRef`
      Then the 200 integration response retains `credentialsRef: "secret://provider"`
      When the client sends the same update with `credentialsRef: null`
      Then the 200 integration response has a cleared credentials reference
      And the route still returns only redacted credential state

    Scenario: Inline credentials are retained or cleared explicitly
      Given an existing integration has encrypted inline credentials
      When an authorized client omits `credentials` from the PATCH body
      Then the encrypted material is retained
      When the client sends `credentials: null`
      Then ciphertext, IV and authentication tag are cleared
      And the public DTO exposes `hasCredentials` rather than plaintext

  @gap @future
  Rule: Credential rotation and integration deletion are not web capabilities

    Scenario: The administrator wants to rotate a provider token
      Given an existing integration card is visible
      When the administrator inspects its controls
      Then only enable/disable is rendered
      And there is no credential rotation or delete action
