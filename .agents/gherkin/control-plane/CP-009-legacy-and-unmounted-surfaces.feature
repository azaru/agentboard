# Card: CP-009 — legacy and unmounted control-plane surfaces
# Status: @implemented
# Evidence:
# - packages/server/src/http/static.ts:81-134
# - packages/server/src/http/static.test.ts:83-95
# - packages/server/src/http/routes/projects.ts:34-80
# - packages/server/src/http/routes/projects.test.ts:144-153
# - packages/server/src/http/routes/projectIntegrations.ts:35-95
# - packages/server/src/http/routes/projectIntegrations.test.ts:109-118
# - packages/server/src/app.ts:46-98
# - packages/server/src/server.integration.test.ts:97-111
@implemented @http @boundary @mvp
Feature: CP-009 legacy and unmounted control-plane surfaces
  As a control-plane client
  I want the current route boundary to expose only the canonical surfaces
  So that legacy APIs and UI fallback cannot masquerade as supported behavior

  Background:
    Given the server registers the canonical API and static UI routes
    And no legacy Product Reset compatibility route family is registered

  Rule: API requests remain outside the static UI fallback

    Scenario: API paths stay outside the UI route
      Given the static UI boundary is registered below `/ui`
      And an API handler is registered at `GET /v1/health-test`
      When a client requests `GET /v1/health-test`
      Then the API handler returns 200 with `{ ok: true }`
      And the static boundary does not replace the API response with `index.html`

  Rule: Project administration does not mount legacy project surfaces

    Scenario: Templates and legacy project subroutes are not mounted
      Given the canonical project routes are registered
      When a client requests `GET /v1/project-templates`
      And a client requests `GET /v1/projects/project-1/tasks`
      Then both responses are 404
      And no legacy project handler is invoked

  Rule: Integration administration does not expose discovery or catalog routes

    Scenario: Integration discovery and catalog routes are not mounted
      Given the canonical project integration routes are registered
      When a client requests `POST /v1/projects/project-1/integrations/discover`
      And a client requests `POST /v1/projects/project-1/integrations/catalog`
      Then both responses are 404
      And no discovery or catalog operation is invoked

  Rule: The composed server rejects legacy route families

    Scenario: Legacy route families are absent from real server composition
      Given the real server composition is running with an authenticated administrator
      When the administrator requests `/v1/adapter-providers`, `/v1/events`, `/v1/runs?status=pending`, or `/v1/projects/:projectId/tasks`
      Then each response is 404
      And the server exposes only the canonical project, integration, runner, job and Product Reset route families
