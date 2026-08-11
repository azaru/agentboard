# Card: CP-006 — loading, empty, error and strict typed-client behavior
# Status: @implemented
# Evidence:
# - packages/web/src/hooks/useAsyncResource.ts:5-55
# - packages/web/src/hooks/useProjectData.ts:5-18
# - packages/web/src/hooks/useSetupData.ts:5-14
# - packages/web/src/hooks/useWorkspace.ts:23-99
# - packages/web/src/components/Feedback.tsx:3-29
# - packages/web/src/api/client.ts:68-92
# - packages/api-client/src/http.ts:27-90
# - packages/api-client/src/resources/projects.ts:16-66
# - packages/api-client/src/resources/integrations.ts:13-65
# - packages/api-client/src/resources/productReset.ts:75-452
# - packages/api-client/src/client.test.ts:6-83
# - packages/api-client/src/productReset.test.ts:50-258
# - packages/contracts/src/wire/apiError.ts:1-8
# - packages/contracts/src/wire/projectAdmin.ts:7-61
# - packages/contracts/src/product-reset/product-reset.test.ts:84-376
@implemented @contracts @errors @loading @mvp
Feature: CP-006 loading, empty, error and strict typed-client behavior
  As an AgentBoard administrator
  I want predictable feedback while requests load or fail
  So that I can retry without losing the product boundary

  Background:
    Given the web UI calls only `@agentboard/api-client`
    And API responses are parsed at the typed client boundary

  Rule: Shared resources distinguish initial loading from refresh

    Scenario: A resource has no data yet
      Given an async resource starts with `data = null`
      When its request is pending
      Then the owning screen shows its loading label
      And it does not render stale content as successful data

    Scenario: A resource is refreshed with existing data
      Given a resource already has data
      When the administrator presses Refresh
      Then it marks the resource as refreshing
      And a successful response replaces the data

    Scenario: An obsolete result is ignored after a dependency or route change
      Given a request started for an earlier dependency or route
      When its result resolves after a newer request has become current
      Then the obsolete result is ignored
      And it cannot overwrite the newer route's state

  Rule: Loading, empty and error states are visible and retryable

    Scenario: A project, Setup or Collaborative edits request fails initially
      Given the corresponding API request returns a typed error
      When the screen finishes loading
      Then it shows `We could not load this view.` and the API message
      And it offers `Try again`

    Scenario: A collection is empty
      Given a successful response contains an empty project, session, runner, repository or integration list
      When the owning panel renders
      Then it shows the relevant empty-state copy and its available CTA

    Scenario: A retry succeeds
      Given the previous load failed
      When the administrator presses `Try again` or `Refresh`
      And the next request returns valid data
      Then the error state disappears
      And the new data is rendered

  Rule: The API client sends same-origin JSON and validates status and schema

    Scenario: An authenticated JSON request is made
      Given an `AgentBoardApiClient` has a token and base URL
      When it calls a project, integration or Product Reset method
      Then it sends JSON with `Content-Type: application/json`
      And it sends `Authorization: Bearer <token>`
      And project and session identifiers are URL encoded

    Scenario: Typed collection filters are encoded at the client boundary
      Given a client lists sessions with `jiraIssueId`, `jiraIssueKey`, `stage` and `status`
      And it lists repositories with `enabledOnly: true`
      When those methods are called
      Then the request query contains the four session filters and `enabledOnly=true`
      And an absent filter is not emitted
      And the server rejects unknown query keys or invalid values with 400

    Scenario: A successful response has the expected status and shape
      Given a project request expects 200 or a create request expects 201
      When the response has that status and parses against its strict contract
      Then the typed value is returned to the web screen

    Scenario: An API error has the public error shape
      Given a response contains `{ error: { code, message } }` with a non-expected status
      When the client processes it
      Then it throws `AgentBoardApiError` with status, code and message
      And the web layer converts it to a user-facing error

    Scenario: A non-JSON or malformed error response uses a typed fallback
      Given a non-expected response contains plain text or an object without string `error.code` and `error.message`
      When the transport processes the response
      Then the resource throws `AgentBoardApiError` with the HTTP status
      And it uses code `unknown` and the method-specific fallback message

    Scenario: The network is unavailable
      Given `fetch` rejects
      When the transport handles the request
      Then it throws a `Network error: …`
      And the owning screen shows a retryable error

    Scenario: A no-content job claim is returned
      Given an agent-job claim returns HTTP 204
      When the Product Reset client handles it
      Then it returns `null` instead of parsing a JSON body

    Scenario: A response contains an unknown field
      Given a 201 response includes an unexpected top-level field
      When the strict schema parses it
      Then the client rejects the response with a validation error

  Rule: The inherited transport exposes generic raw and request operations

    Scenario: Public raw preserves a non-JSON response
      Given an `AgentBoardApiTransport` calls `raw('/health')`
      When fetch returns a non-JSON response with status 200
      Then it returns `ApiResponse` status, ok and the plain-text body
      And it does not apply a resource schema

    Scenario: Public request serializes a body through raw
      Given an `AgentBoardApiTransport` calls `request('POST', '/v1/projects', { name: 'Acme' })`
      When the request is sent
      Then it delegates to `raw()` with the method and JSON-stringified body
      And it returns the generic `ApiResponse` without resource parsing

  @gap @future
  Rule: Authentication errors do not have a global session recovery path

    Scenario: A request returns 401 after the token was accepted
      Given a screen is authenticated in memory
      When its API request returns 401
      Then the screen shows the request error and retry affordance
      And no shared handler clears `sessionStorage` or redirects to AuthScreen
