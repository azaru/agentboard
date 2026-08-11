# Card: CP-004 — GitHub repository mappings and runner pairing onboarding
# Status: @implemented
# Evidence:
# - packages/web/src/screens/setup/RepositoryPanel.tsx:27-123
# - packages/web/src/screens/setup/RunnerPanel.tsx:20-159
# - packages/web/src/view-models/runnerPairing.ts:19-99
# - packages/web/src/view-models/runnerPairing.test.ts:8-58
# - packages/web/src/view-models/status.ts:37-40
# - packages/api-client/src/client.ts:136-173
# - packages/api-client/src/resources/productReset.ts:193-303
# - packages/contracts/src/product-reset/repositories.ts:19-137
# - packages/contracts/src/product-reset/runner.ts:13-79
# - packages/contracts/src/product-reset/product-reset.test.ts:225-251,329-376
# - packages/server/src/http/routes/productReset.test.ts:234-255
# - packages/core/src/projects.ts:209-264
@implemented @repositories @runner @mvp
Feature: CP-004 GitHub repository mappings and runner pairing onboarding
  As an AgentBoard administrator
  I want to map verified repositories to a customer-owned runner
  So that local paths and execution credentials remain on the customer host

  Background:
    Given the administrator is on a project's Setup screen
    And the runner is project-scoped and capability-scoped

  Rule: Repository registration is metadata-only

    Scenario: A repository mapping is registered
      Given owner `acme`, name `payments` and mapping key `payments`
      When the administrator submits `Verify and register`
      Then the client sends a GitHub locator and mapping key to `POST /v1/projects/:projectId/repositories`
      And the server response contains the canonical repository identity
      And the success message says the local path stays private to the runner

    Scenario: A repository identity is invalid
      Given the mapping key or owner/name violates the repository contract
      When the API client validates the request
      Then it rejects the input before accepting a non-canonical identity

    Scenario: Repository mappings are listed
      Given the API returns repository mappings
      When the Repository panel renders
      Then it shows `fullName`, mapping key and Enabled/Disabled
      And it never shows a local checkout path or source body

    Scenario: No repository mappings exist
      Given the repository list is empty
      When the Repository panel renders
      Then it shows `No repositories mapped yet.`

  Rule: Administrators create one-time runner pairings

    Scenario: A pairing code is created
      Given the runner name is ` Production EU runner `
      When the administrator presses `Create pairing code`
      Then the client sends the trimmed name to `POST /v1/projects/:projectId/runner-pairings`
      And the screen shows the one-time code and expiration time

    Scenario: An empty runner name uses the default
      Given the runner name contains only whitespace
      When the pairing form is submitted
      Then the request uses `Customer runner`

    Scenario: Pairing creation fails
      Given the pairing endpoint returns an API error
      When the request finishes
      Then Setup shows the API message
      And no onboarding result is shown

    Scenario: The one-time code is copied
      Given a pairing result is visible and clipboard access is available
      When the administrator presses `Copy code`
      Then the pairing code is written to the clipboard
      And the screen warns that it will not be shown again after leaving Setup

    Scenario: Clipboard access is unavailable
      Given `navigator.clipboard.writeText` rejects
      When the administrator presses `Copy code`
      Then the screen says `Clipboard access was not available. Copy the code manually.`

  @boundary_simulated
  Rule: The customer runner exchanges the pairing outside the browser

    Scenario: A customer runner exchanges a one-time code
      Given a runner has the pairing code, runner key, name, version, protocol and capabilities
      When it calls unauthenticated `POST /v1/runner-pairings/exchange`
      Then the server returns a canonical runner registration and scoped runner token
      And the browser is not involved in the exchange

    Scenario: A revoked runner is rendered with a danger status
      Given the runner list contains a registration with status `revoked`
      When the Runner panel renders
      Then it shows the runner row with the `Revoked` danger badge

    Scenario: Pairing onboarding uses a mapping sentinel when none are enabled
      Given the setup data contains no enabled repository mappings
      When the web view builds onboarding text
      Then the runtime config includes `<MAPPING_KEY_FROM_SETUP>` and a local clone placeholder
      And no repository path is sent to the server

    Scenario: Pairing onboarding contains only customer-side placeholders
      Given enabled mapping keys are `payments` and `docs`
      When the web view builds onboarding text
      Then it uses the current AgentBoard origin and project ID
      And it includes placeholders for runner ID, runner token and local clone paths
      And it does not include model credentials, local Git credentials, or source content
      And actual local clone paths, local model/agent credentials, and local Git credentials remain on the customer host
      And provider integration credentials remain in the separate encrypted server-side setup

  @gap @future
  Rule: Runner revocation and mapping lifecycle controls are not visible

    Scenario: The administrator inspects an existing runner or mapping
      Given a runner or repository mapping is listed
      When the administrator inspects its available controls
      Then no revoke, edit, delete or enable/disable mapping action is rendered
