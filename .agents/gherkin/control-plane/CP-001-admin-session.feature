# Card: CP-001 — admin session and same-origin bearer access
# Status: @implemented
# Evidence:
# - packages/web/src/screens/AuthScreen.tsx:4-46
# - packages/web/src/App.tsx:15-24
# - packages/web/src/api/client.ts:13-50
# - packages/api-client/src/http.ts:27-90
# - packages/server/src/http/auth.ts:53-75
@implemented @auth @mvp
Feature: CP-001 admin session and same-origin bearer access
  As an AgentBoard administrator
  I want to open the control plane with an admin token
  So that project and Product Reset requests use the authenticated session

  Background:
    Given the browser is on the AgentBoard `/ui` application
    And the web client uses the current window origin as the API base URL

  Rule: The authentication form accepts a non-empty token only

    Scenario: No token is present when the application starts
      Given `sessionStorage` has no `agentboard.adminToken`
      When the application renders
      Then it shows the admin token form
      And it does not create an authenticated API client

    Scenario: A blank token is rejected locally
      Given the token field contains only whitespace
      When the administrator submits the form
      Then the form shows `Paste an admin token to access this project.`
      And no API request is started

    Scenario: A token is accepted and stored for the browser session
      Given the token field contains ` admin-token `
      When the administrator submits the form
      Then the in-memory token is `admin-token`
      And `sessionStorage` stores `admin-token` under `agentboard.adminToken`
      And subsequent API requests carry `Authorization: Bearer admin-token`

  Rule: Sign-out clears browser authentication state

    Scenario: The administrator signs out
      Given an authenticated application with an admin token
      When the administrator presses `Sign out`
      Then the token is removed from `sessionStorage`
      And the application returns to the admin token form

  @gap @future
  Rule: Token expiry and storage write failures have no dedicated recovery UI

    Scenario: Session storage read throws at startup
      Given `sessionStorage.getItem` throws while the application initializes
      When the auth store reads the browser token
      Then it returns no token and the application shows the admin token form

    Scenario: Session storage clear throws during sign-out
      Given an authenticated application and `sessionStorage.removeItem` throws
      When the administrator presses `Sign out`
      Then the storage exception is swallowed
      And the in-memory token is cleared and the admin token form is shown

    Scenario: The stored token is rejected by the API
      Given `sessionStorage` contains a token that the server rejects with 401
      When the first API request is made
      Then the affected screen shows its typed API error and retry action
      And the application does not automatically clear the token or sign out

    Scenario: Session storage refuses a new token
      Given `sessionStorage.setItem` throws while the form is submitted
      When the administrator submits a non-empty token
      Then the write exception is not converted into an inline authentication error
