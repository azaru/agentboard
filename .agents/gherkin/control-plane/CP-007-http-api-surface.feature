# Card: CP-007 — HTTP API surface and boundary contracts
# Status: @implemented
# Evidence:
# - packages/server/src/app.ts:46-98
# - packages/server/src/app.ts:55-72
# - packages/server/src/http/auth.ts:19-90
# - packages/server/src/http/errors.ts:8-16
# - packages/server/src/http/routes/projects.ts:34-80
# - packages/server/src/http/routes/projectIntegrations.ts:35-95
# - packages/server/src/http/routes/productReset.ts:31-82,96-127,144-434
# - packages/server/src/http/routes/projects.test.ts:56-151
# - packages/server/src/http/routes/projectIntegrations.test.ts:51-117
# - packages/server/src/http/routes/productReset.test.ts:72-331
# - packages/api-client/src/resources/projects.ts:16-66
# - packages/api-client/src/resources/integrations.ts:13-65
# - packages/api-client/src/resources/productReset.ts:75-452
@implemented @http @api @boundary_simulated @mvp
Feature: CP-007 HTTP API surface and boundary contracts
  As a control-plane client or customer-hosted runner
  I want every mounted API boundary to have an explicit contract
  So that authentication, scope, payloads, statuses and failures remain observable

  Background:
    Given the server is composed with the canonical route permission map
    And authenticated routes use a Bearer token unless the scenario says the route is public
    And project-scoped routes require an admin or the exact authenticated project scope
    And API errors use `{ error: { code, message } }`
    And unhandled exceptions serialize as 500 `internal_error` at the server boundary

  Rule: Health and project administration expose only the canonical project surface

    Scenario: The public health probe returns readiness
      Given the server is running
      When a client sends `GET /health` without authentication
      Then the response is 200 with `{ ok: true }`
      And no project or Product Reset permission is required

    Scenario: An admin creates a project through the canonical body
      Given an admin sends `POST /v1/projects` with strict `{ name, slug?, integrations? }`
      When the project create route parses and delegates the body
      Then the response is 201 with `{ project, integrations }`
      And a malformed or unknown body field is 400 while mapped core failures are 404, 409 or 422

    Scenario: Project listing respects admin and scoped identities
      Given `GET /v1/projects` accepts roles admin, worker and adapter
      When an admin requests the list
      Then it returns 200 with every project
      And a worker or adapter with a project scope receives only that project
      And an unscoped non-admin receives 403 `forbidden`

    Scenario: A project is resolved by UUID or slug at the API boundary
      Given an admin, worker or adapter calls `GET /v1/projects/:id`
      When `:id` is an existing UUID or slug in the caller's scope
      Then it returns 200 with strict `ProjectSummary`
      And an unknown project returns 404 while a cross-project request returns 403

    Scenario: An admin deletes a project without a web control
      Given an admin calls `DELETE /v1/projects/:id`
      When the project resolves and deletion succeeds
      Then the response is 204 with no response body
      And a missing project returns 404 while a non-admin is denied by auth or scope

    Scenario: An authorized identity lists project integrations
      Given `GET /v1/projects/:id/integrations` accepts admin, worker and adapter
      When the project resolves in the caller's scope
      Then the response is 200 with an integration array
      And an unauthorized project is not read

    Scenario: An admin creates a project integration
      Given an admin sends `POST /v1/projects/:id/integrations` with a strict integration body
      When the project resolves in the caller's scope
      Then the response is 201 with a redacted integration DTO
      And malformed input is 400 while mapped not-found, conflict and validation failures return 404, 409 or 422

    Scenario: An admin updates a project integration
      Given an admin sends `PATCH /v1/projects/:id/integrations/:integrationId` with a strict update body
      When the project and integration resolve in the caller's scope
      Then the response is 200 with a redacted integration DTO
      And malformed input is 400 while mapped not-found, conflict and validation failures return 404, 409 or 422

    Scenario: Integration update distinguishes omission from explicit null
      Given an existing integration has a credentials reference or encrypted inline credentials
      When `PATCH /v1/projects/:id/integrations/:integrationId` omits `credentialsRef` or `credentials`
      Then the corresponding stored value is retained
      When the same fields are supplied as `null`
      Then the corresponding reference or encrypted material is cleared

  Rule: Unexpected exceptions use the global internal error boundary

    @boundary_simulated @gap @privacy
    Scenario: An unexpected handler error returns its raw message in internal_error
      Given a route handler throws `Error('provider secret detail')`
      When the global Fastify error handler catches the exception
      Then it returns status 500 with `{ error: { code: "internal_error", message: "provider secret detail" } }`
      And the current boundary logs the stack but does not redact the raw error message

  Rule: CollaborativeEdit routes expose the human-agent boundary and list filters

    Scenario: A human or adapter starts a project-scoped CollaborativeEdit
      Given an admin or adapter calls `POST /v1/projects/:projectId/collaborative-edit-sessions`
      And the strict body contains `stage`, a Jira locator and a non-empty idempotency key
      When the project access and body checks succeed
      Then the response is 201 with a public CollaborativeEdit session
      And malformed input is 400 while Product Reset failures serialize as 403, 404 or 409

    Scenario: An admin lists CollaborativeEdit sessions with supported filters
      Given an admin calls `GET /v1/projects/:projectId/collaborative-edit-sessions`
      When the query contains only optional `jiraIssueId`, `jiraIssueKey`, `stage` and `status`
      Then the response is 200 with a public session array filtered by those values
      And an unknown query key, empty Jira value or invalid stage/status returns 400

    Scenario: An admin reads a public CollaborativeEdit session
      Given an admin calls `GET /v1/projects/:projectId/collaborative-edit-sessions/:sessionId`
      When the session belongs to the requested project
      Then the response is 200 with strict public session data
      And a missing or cross-project session is surfaced as the Product Reset not-found/scope error

    Scenario: An admin reads a CollaborativeEdit workspace
      Given an admin calls `GET /v1/projects/:projectId/collaborative-edit-sessions/:sessionId/workspace`
      When the session and project scope are valid
      Then the response is 200 with current Jira read-through data and collaboration detail
      And provider or Product Reset failures serialize as 403, 404 or 409

    Scenario: An admin answers a CollaborativeEdit question
      Given an admin calls `POST /v1/projects/:projectId/collaborative-edit-sessions/:sessionId/answer`
      And the strict body contains `questionId`, a non-empty answer up to 20,000 characters and an idempotency key
      When the request is accepted
      Then the response is 200 with updated workspace detail
      And malformed input is 400 while Product Reset failures serialize as 403, 404 or 409

    Scenario: An admin approves a CollaborativeEdit proposal
      Given an admin calls `POST /v1/projects/:projectId/collaborative-edit-sessions/:sessionId/approve`
      And the strict body contains `proposalId`, `expectedRevision` and an idempotency key
      When the request is accepted
      Then the response is 200 with discriminated `accepted` or `conflict` approval data
      And malformed input is 400 while Product Reset failures serialize as 403, 404 or 409

  Rule: Runner pairing, runner administration and repository mapping are explicit

    Scenario: An admin creates a runner pairing
      Given an admin calls `POST /v1/projects/:projectId/runner-pairings`
      And the strict body contains a name and optional integer `expiresInSeconds` from 60 through 86,400
      When the project is authorized
      Then the response is 201 with pairing id, one-time code and expiry
      And malformed input is 400 while Product Reset failures serialize as 403, 404 or 409

    Scenario: A customer runner exchanges a pairing without Bearer auth
      Given a runner calls public `POST /v1/runner-pairings/exchange`
      And the body contains pairing code, runner registration fields and at least one capability
      When the one-time pairing is valid
      Then the response is 201 with runner registration and runner token
      And malformed input is 400 while consumed, expired, unknown or conflicting pairings serialize as Product Reset 403, 404 or 409

    Scenario: An admin lists project runners
      Given an admin calls `GET /v1/projects/:projectId/runners`
      When the project scope is valid
      Then the response is 200 with runner registrations
      And a missing or unauthorized project is not exposed

    Scenario: A scoped worker heartbeats a runner
      Given a worker calls `POST /v1/projects/:projectId/runners/:runnerId/heartbeat`
      And its authenticated capability scope is non-empty
      When the optional strict capabilities body is valid
      Then the response is 200 with the canonical runner registration
      And a non-worker, empty capability scope or malformed body is rejected with 403 or 400

    Scenario: An admin registers a repository mapping
      Given an admin calls `POST /v1/projects/:projectId/repositories`
      And the strict body contains a GitHub locator, mapping key and optional enabled flag
      When the provider identity is accepted
      Then the response is 201 with canonical repository mapping metadata
      And malformed input is 400 while Product Reset failures serialize as 403, 404 or 409

    Scenario: An admin lists repository mappings with an enabled filter
      Given an admin calls `GET /v1/projects/:projectId/repositories`
      When the query is absent or contains only `enabledOnly=true` or `enabledOnly=false`
      Then the response is 200 with repository mappings
      And an unknown query key or any other enabledOnly value returns 400

  Rule: Worker job claim and fenced mutations are HTTP boundaries over typed jobs

    Scenario: A worker claims a Product Reset job or receives no content
      Given a worker with non-empty capabilities calls `POST /v1/projects/:projectId/agent-jobs/claim`
      And the strict body contains optional integer `leaseDurationSeconds` from 30 through 3,600
      When no eligible job exists
      Then the response is 204 with no JSON body
      When an eligible job exists
      Then the response is 200 with job, lease and bounded claim context
      And malformed input or empty capability scope is rejected with 400 or 403

    Scenario: A worker heartbeats a claimed job
      Given a worker calls `POST /v1/projects/:projectId/agent-jobs/:jobId/heartbeat`
      And the body contains a lease and optional extension from 30 through 3,600 seconds
      When the lease fence is current
      Then the response is 200 with the replacement lease
      And malformed, unauthorized or stale mutations return 400, 403 or 409

    Scenario: A worker completes a claimed job
      Given a worker calls `POST /v1/projects/:projectId/agent-jobs/:jobId/complete`
      And the body contains a current lease and a primitive-matching discriminated result
      When completion is accepted
      Then the response is 200 with `{ status: "succeeded", result }`
      And malformed, unauthorized or stale mutations return 400, 403 or 409

    Scenario: A worker fails a claimed job
      Given a worker calls `POST /v1/projects/:projectId/agent-jobs/:jobId/fail`
      And the body contains a current lease, bounded error and boolean retryable flag
      When failure is accepted
      Then the response is 200 with `{ status: "failed", error, retryable }`
      And malformed, unauthorized or stale mutations return 400, 403 or 409

  Rule: Execution has a backend API surface but no web screen

    Scenario: An admin creates an implementation Execution
      Given an admin calls `POST /v1/projects/:projectId/execution-sessions`
      And the strict body contains stage `implementation`, a Jira locator and an idempotency key
      When the project scope and provider read succeed
      Then the response is 201 with an Execution session
      And malformed input or Product Reset failures return 400, 403, 404 or 409

    Scenario: An admin lists Execution sessions
      Given an admin calls `GET /v1/projects/:projectId/execution-sessions`
      When the project scope is valid
      Then the response is 200 with Execution session read models
      And no browser screen consumes this route today

    Scenario: An admin reads one Execution session
      Given an admin calls `GET /v1/projects/:projectId/execution-sessions/:sessionId`
      When the session belongs to the requested project
      Then the response is 200 with the strict Execution session contract
      And missing, unauthorized or Product Reset failures remain 403, 404 or 409
      And no browser screen consumes this route today
