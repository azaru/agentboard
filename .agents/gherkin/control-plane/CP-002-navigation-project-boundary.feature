# Card: CP-002 — navigation and project administration boundary
# Status: @implemented
# Evidence:
# - packages/web/src/view-models/router.ts:1-70
# - packages/web/src/view-models/router.test.ts:10-33
# - packages/web/src/App.tsx:28-51
# - packages/web/src/components/AppShell.tsx:17-39
# - packages/web/src/screens/ProjectsScreen.tsx:11-121
# - packages/web/src/screens/SetupScreen.tsx:14-71
# - packages/api-client/src/resources/projects.ts:16-66
# - packages/server/src/http/routes/projects.ts:34-78
# - packages/server/src/http/routes/projects.test.ts:56-151
# - packages/contracts/src/wire/projectAdmin.ts:7-61
@implemented @projects @navigation @mvp
Feature: CP-002 navigation and project administration boundary
  As an AgentBoard administrator
  I want to select or create a project and reach its Product Reset surfaces
  So that project scope is explicit in every control-plane URL

  Background:
    Given the administrator has an authenticated web session
    And the application is mounted below `/ui`

  Rule: Only canonical UI routes are recognized

    Scenario: The project selector route is opened
      Given the path is `/ui`, `/ui/` or `/ui/projects`
      When the route is parsed
      Then the application renders the Projects screen

    Scenario: A project root is opened
      Given the path is `/ui/projects/project-1`
      When the route is parsed and the project is loaded
      Then the application shows `Opening collaborative edits…`
      And it navigates to `/ui/projects/project-1/collaborative-edits`

    Scenario: A project Setup route is opened
      Given the path is `/ui/projects/project-1/setup`
      When the route is parsed and the project is loaded
      Then the application renders the Setup screen
      And it keeps the project identifier in the canonical Setup URL

    Scenario: The canonical workspace route preserves encoded identifiers
      Given the path is `/ui/projects/project%2Fone/collaborative-edits/session-1`
      When the route is parsed
      Then the project identifier is `project/one`
      And the session identifier is `session-1`

    @boundary_simulated
    Scenario: Malformed percent-encoding remains a raw route segment
      Given the path is `/ui/projects/%E0%A4%A/collaborative-edits/session-1`
      When the route parser catches a `decodeURIComponent` failure
      Then it keeps the malformed project segment as `%E0%A4%A`
      And it still returns a workspace route without throwing

    Scenario: An unknown route is opened
      Given the path is `/ui/projects/project-1/other`
      When the route is parsed
      Then the application shows `That workspace does not exist`
      And it offers a button back to `/ui/projects`

  Rule: The project list has observable loading, empty, error and selection states

    Scenario: Projects are still loading
      Given `GET /v1/projects` has not completed
      When the Projects screen renders
      Then it shows `Loading projects…`

    Scenario: Existing projects are returned
      Given `GET /v1/projects` returns one or more strict `ProjectSummary` values
      When the Projects screen renders
      Then it shows each project name and slug
      And pressing a project card navigates to its Collaborative edits list

    Scenario: No projects are returned
      Given `GET /v1/projects` returns an empty array
      When loading completes
      Then it shows `No projects yet`
      And it opens the create-project panel

    Scenario: Project listing fails
      Given `GET /v1/projects` returns an API error
      When loading completes
      Then it shows the API message and `Try again`
      And pressing `Try again` starts a new list request

  Rule: Project creation uses the canonical project contract

    Scenario: A project is created
      Given the administrator enters ` Acme platform `
      When the create form is submitted
      Then the client sends `POST /v1/projects` with `{ name: "Acme platform" }`
      And a 201 response is validated as `{ project, integrations }`
      And the browser navigates to that project's Setup route

    Scenario: Project creation fails with an API error
      Given the create-project request returns a typed API error
      When the create form finishes
      Then the inline notice shows the API message or its create-project fallback
      And the form remains available without navigating to a project

    Scenario: An empty project name is submitted
      Given the project name is blank after trimming
      When the administrator submits the form
      Then it shows `Enter a project name.`
      And it does not send `POST /v1/projects`

  @boundary_simulated
  Rule: Project scope is enforced by the authenticated API boundary

    Scenario: A scoped identity reads its own project
      Given a token scoped to project UUID `project-1`
      When it requests the matching project or slug
      Then the server resolves the project and returns a canonical `ProjectSummary`

    Scenario: A project URL is unavailable
      Given the ProjectFrame requests `GET /v1/projects/missing-project`
      When the API returns 404 `not_found`
      Then the project frame shows the API message and `Try again`
      And it does not render a project Setup or Collaborative edits screen

    Scenario: A non-admin project list remains scoped
      Given a worker or adapter token is scoped to project UUID `project-1`
      When it requests `GET /v1/projects`
      Then the server returns only the scoped project
      And an unscoped worker or adapter receives 403 `forbidden`

    Scenario: A scoped identity reads another project
      Given a token scoped to project UUID `project-1`
      When it requests project `other-project`
      Then the server returns 403 `forbidden`
      And it does not expose the other project's data

  @boundary_simulated @gap @future
  Rule: Delete exists only as an API boundary, not as a web control

    Scenario: An authorized delete is called outside the web UI
      Given an admin client calls `DELETE /v1/projects/api-project`
      When the server authorizes and deletes the project
      Then it returns 204
      And a missing project returns 404

    Scenario: The administrator looks for project deletion in the web UI
      Given the Projects screen shows a project card
      When the administrator inspects its available controls
      Then no delete action is rendered
      And the web client does not call the delete endpoint
