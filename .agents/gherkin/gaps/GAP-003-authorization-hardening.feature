# Card: GAP-003 — authorization-hardening
# Status: @gap
# Not implemented as a complete application-policy guarantee. Transport
# checks enforce bearer role and projectId; target behavior must remain true for
# every core caller, worker, adapter, and future transport.

# Actor/capability
# organization member, project-scoped worker, adapter, or admin.

# Evidence:
# Evidence of current boundary:
# - packages/server/src/http/auth.ts:53-89 (HTTP token/role/project checks)
# - packages/core/src/auth.ts:45-112 (token identity includes organizationId,
#   but verifyToken does not authorize a requested project)
# - packages/core/src/projects.ts:168-182 (listProjects is unfiltered)
# - packages/core/src/product-reset/application/productResetService.ts:312-325
#   (runner/token/job checks and existence-only project assertion)
# - packages/core/src/product-reset/application/productResetService.ts:130-150
#   (application ports accept projectId/actor but not an organization policy)
# - packages/core/migrations/001_init.sql:50-62
#   (API-key organization_id and project_id are independent nullable FKs)

@gap @future @phase_2
Feature: GAP-003 Core authorization hardening for organization and role

  Background:
    Given a caller has an authenticated identity and requests a Product Reset operation

  Rule: Core policy should enforce organization membership independently of HTTP
    Scenario: An organization member accesses one of its projects through any core entry point
      Given the caller's organization owns the requested project
      When the caller invokes a Product Reset application operation directly or through HTTP
      Then core authorization should allow only the roles and capabilities assigned to that organization/project

    Scenario: An identity from another organization attempts a project operation
      Given the caller token organization does not own the requested project
      When the caller invokes create, read, runner, repository, execution, or job operations
      Then core should reject the request before reading or mutating project state

  Rule: Role and capability policy should be canonical in core, not duplicated only in routes
    Scenario: A worker or adapter calls the application port with an invalid role
      Given a caller bypasses the Fastify route and presents an identity whose role cannot perform the operation
      When core receives the call
      Then core should return forbidden without relying on transport route permissions

    Scenario: A valid project-scoped worker operates only its assigned primitive/stage
      Given a worker is paired to the project with a narrow capability set
      When it claims or mutates a different primitive or stage
      Then the core policy should reject it with a stable authorization error

  Rule: Current direct-core behavior is narrower than the target policy
    @gap
    Scenario: A direct project listing ignores token organization and project scope
      Given a token identity contains organizationId or projectId
      When a direct core caller invokes listProjects
      Then the current helper returns all projects ordered by name
      And the target organization/member policy is not enforced by that helper

    @gap
    Scenario: The current Product Reset project assertion checks existence only
      Given a direct caller supplies a project identifier and actor
      When the application asserts the project before a runner or Execution operation
      Then it rejects an unknown project
      But it does not independently reject a known project owned by another organization

    @gap
    Scenario: The current API-key schema does not bind project scope to organization scope
      Given a persisted API key contains both organization_id and project_id
      When PostgreSQL checks the API-key row
      Then it validates each foreign key independently
      But it does not prove that the referenced project belongs to the referenced organization
      And the target policy requires one canonical organization/project authorization invariant in core and persistence
