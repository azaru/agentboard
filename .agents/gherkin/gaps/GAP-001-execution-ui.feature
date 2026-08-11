# Card: GAP-001 — execution-ui
# Status: @gap
# Target behavior; current code exposes typed HTTP client methods but no
# execution screen.

# Actor/capability
# project administrator reviews an execution and its repository deliveries in
# the control-plane UI.

# Evidence:
# Evidence of absence:
# - packages/web/src/App.tsx:8-13,36-46 (routes projects, setup, workspace,
#   collaborative edits; no execution route)
# - packages/web/src/screens/ProjectsScreen.tsx:24-27,50-55 (MVP copy only
#   mentions collaborative edits)
# - packages/web/src/screens/SetupScreen.tsx:37-71 (runner/repository/
#   integration setup only)
# Existing API seam (not a UI implementation):
# - packages/api-client/src/resources/productReset.ts:390-440
# - packages/server/src/http/routes/productReset.ts:395-434
# - packages/web/src/view-models/status.ts:25-31 (status map only)
# - packages/core/src/product-reset/application/productResetService.ts:520-526
#   (backend accepts a locator/snapshot without checking approval provenance)

@gap @future @phase_2
Feature: GAP-001 Execution UI and result read model

  Background:
    Given the current web application has no execution route or execution screen
    And the future UI should start from an approved Jira issue, although the current backend accepts a locator without proving approval provenance

  Rule: The control plane should expose execution creation and project-scoped history
    Scenario: An administrator starts an execution from an approved Jira issue
      Given a project has an approved Jira issue and an execution-capable runner
      When the administrator opens the execution UI and submits implementation with an idempotency key
      Then the UI should create the execution and navigate to its detail view

    Scenario: The administrator reviews queued, running, verifying, completed, and failed executions
      Given execution sessions exist for the current project
      When the administrator opens the execution list or detail view
      Then the UI should display status, Jira revision, active job, failure, and updated time
      And it should never show another project's execution

  Rule: Execution results should be a first-class read model
    Scenario: Completed deliveries are returned and rendered per repository
      Given an execution has completed deliveries with commit and optional pull request metadata
      When the administrator opens its detail view
      Then the UI should show repository identity, branch/SHA, PR URL, and evidence

    Scenario: Failed execution remains diagnosable without exposing local paths
      Given an execution failed or returned an invalid delivery
      When the administrator opens the detail view
      Then the UI should show a safe failure and retryability state
      And it should not show customer-local paths or provider secrets
