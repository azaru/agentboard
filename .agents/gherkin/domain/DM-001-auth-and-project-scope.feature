# Card: DM-001 — auth-and-project-scope
# Status: @implemented
# Evidence:
# - packages/server/src/http/auth.ts:19-90
# - packages/server/src/http/routes/projectRouteTypes.ts:17-34
# - packages/server/src/http/routes/projects.ts:34-80
# - packages/server/src/http/routes/productReset.ts:133-232,325-434
# - packages/server/src/http/auth.test.ts:5-29
# - packages/server/src/http/routes/projects.test.ts:71-153
# - packages/server/src/http/routes/productReset.test.ts:110-156,234-255
# - packages/core/src/projects.ts:168-182
# - packages/core/src/product-reset/application/productResetService.ts:312-325

@implemented @mvp
Feature: DM-001 Authenticated and project-scoped control-plane access
  Background:
    Given the Fastify server is composed with the canonical route permission map
    And each project-scoped route carries its project identifier in the URL

  Rule: Bearer authentication and role permissions are enforced before policy
    Scenario: An allowed role reaches a project operation
      Given an admin token with a valid `Bearer` authorization header
      When the client creates a project with the canonical body
      Then authentication attaches the token identity
      And the project service receives the request
      And the HTTP response is 201 with the canonical project response

    Scenario: Missing, invalid, or insufficient authentication is rejected
      Given a route requiring a known permission
      When the request has no token, an invalid token, or a role outside that permission
      Then the request returns 401 for missing/invalid authentication or 403 for the denied role
      And the application service is not invoked

    Scenario: An unknown route permission fails closed
      Given a route is registered with a permission absent from `ROUTE_PERMISSIONS`
      When the auth pre-handler factory is created
      Then registration raises an unknown-route-permission error

  Rule: Non-admin identities are isolated to their exact project
    Scenario: A scoped worker reads only its project
      Given a worker token scoped to `project-1`
      When it lists projects or accesses `project-1`
      Then the response contains only `project-1`
      And a slug is resolved before the exact project scope is checked

    Scenario: A scoped or unscoped worker cannot cross project boundaries
      Given a worker token scoped to `project-1`, or a worker token with no project scope
      When it accesses `project-2` or any project-scoped route without a project scope
      Then the response is 403
      And the downstream service is not invoked

    Scenario: An admin can operate across project URLs
      Given an authenticated admin token
      When it accesses a project URL that resolves to an existing project
      Then `requireProjectAccess` allows the request

  Rule: Product Reset actor identity and worker scope come from authentication
    Scenario: A human mutation records the authenticated actor
      Given an authenticated admin request to answer a question or approve a proposal
      When the body contains only the documented mutation fields
      Then the server maps the authenticated identity through `productResetActor`
      And no actor supplied in the body can replace it

    Scenario: An empty worker capability list is not unrestricted
      Given a worker token whose capability list is empty
      When it claims, heartbeats, completes, or fails an agent job
      Then the request returns 403 before calling the Product Reset service

  Rule: HTTP authorization and core project policy are distinct boundaries
    @gap
    Scenario: Direct core project listing is not organization-scoped
      Given an authenticated identity is available to a direct core caller
      When the caller invokes listProjects without the Fastify route
      Then core returns projects ordered by name without filtering by the identity organization or project scope
      And the HTTP route remains the current boundary that restricts a worker list to its own project

    @gap
    Scenario: Direct Product Reset project assertion checks existence rather than organization membership
      Given a direct application caller supplies a project identifier and actor
      When the Product Reset service asserts the project before a runner or execution operation
      Then it checks that the project exists
      And it does not independently authorize the actor's organization or role
