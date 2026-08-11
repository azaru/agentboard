# Card: CP-005 — CollaborativeEdit list, workspace and Jira approval
# Status: @implemented
# Evidence:
# - packages/web/src/screens/CollaborativeEditsScreen.tsx:15-101
# - packages/web/src/screens/WorkspaceScreen.tsx:15-90
# - packages/web/src/screens/workspace/CurrentIssuePanel.tsx:5-45
# - packages/web/src/screens/workspace/ConversationPanel.tsx:24-129
# - packages/web/src/screens/workspace/Evidence.tsx:4-53
# - packages/web/src/screens/workspace/ProposalPanel.tsx:21-120
# - packages/web/src/components/RevisionLine.tsx:1-9
# - packages/web/src/hooks/useWorkspace.ts:23-99
# - packages/web/src/view-models/status.ts:15-23
# - packages/web/src/view-models/workspace.ts:6-21
# - packages/web/src/view-models/jira.ts:58-65
# - packages/web/src/view-models/diff.ts:7-53
# - packages/api-client/src/resources/productReset.ts:75-190
# - packages/contracts/src/product-reset/collaborative-edit.ts:18-120
# - packages/contracts/src/product-reset/conversation.ts:18-44
# - packages/contracts/src/product-reset/jira.ts:61-80
@implemented @collaborative_edit @workspace @mvp
Feature: CP-005 CollaborativeEdit list, workspace and Jira approval
  As an AgentBoard administrator
  I want to refine a Jira issue with the customer-owned agent
  So that I can review and approve a concurrency-checked Jira patch

  Background:
    Given the administrator has access to a project
    And the project uses the canonical CollaborativeEdit stages

  Rule: The Collaborative edits list starts sessions from Jira identity

    Scenario: No sessions exist
      Given `GET /v1/projects/:projectId/collaborative-edit-sessions` returns an empty array
      When the list screen renders
      Then it shows `No collaborative edits`
      And it offers `Start a session`

    Scenario: Existing sessions are listed
      Given the API returns one or more strict public session values
      When the list screen renders
      Then each row shows issue key, stage, updated date, Jira revision/hash and status
      And pressing a row opens its canonical workspace route

    Scenario: A business refinement session is created
      Given the administrator selects `business_refinement`
      And enters a valid Jira site URL, project key and issue key
      When the session form is submitted
      Then the client sends the Jira locator and idempotency key without a client-supplied revision
      And a 201 response navigates to the returned session workspace

    Scenario: A technical resolution session is created
      Given the administrator selects `technical_resolution`
      When the valid session form is submitted
      Then the created session is labeled `Technical resolution`

    Scenario: Session creation is rejected
      Given Jira locator or stage validation fails, or the provider returns a conflict
      When the create request finishes
      Then the list screen shows the error message
      And it does not navigate to a workspace

  Rule: The workspace is a Jira read-through view with conversation state

    Scenario: A workspace loads
      Given `GET …/collaborative-edit-sessions/:sessionId/workspace` returns a valid detail
      When the workspace renders
      Then it shows stage, issue key, Jira revision/hash and the mapped status badge
      And it offers a back link and manual Refresh

    Scenario: The Jira snapshot is present
      Given `currentIssue.fields` contains summary, ADF description, labels and custom fields
      When the Current Jira issue panel renders
      Then it shows those fields as read-through data
      And it labels the panel `Never stored as an approved artifact`

    Scenario: The Jira snapshot is absent
      Given `currentIssue` is omitted from the workspace detail
      When the Current Jira issue panel renders
      Then it shows that the Jira snapshot is unavailable
      And it still shows the agent revision

    Scenario: The conversation has no turns
      Given `conversation` is empty
      When the Conversation panel renders
      Then it shows `The runner has not asked a question yet.`

    Scenario: An open agent question is present
      Given `openQuestionId` matches an open question turn
      When the Conversation panel renders
      Then it shows the prompt, rationale and evidence
      And it shows `Answer this question`

  @gap @future
  Rule: Some contract fields are not rendered by the current workspace UI

    Scenario: An expected answer remains invisible in the conversation
      Given an open question turn contains an optional `expectedAnswer`
      When the Conversation panel renders
      Then it shows the prompt, rationale and evidence
      And it does not render the `expectedAnswer` field

  @boundary_simulated @gap
  Rule: Jira revision links do not apply the safe external URL helper

    Scenario: A revision line builds its Jira link from the contract URL
      Given a `JiraIssueIdentity.siteUrl` value passes `JiraIssueIdentitySchema`
      When a session row or workspace renders `RevisionLine`
      Then it concatenates the site URL and encoded issue key into the anchor href
      And it does not apply the `safeExternalUrl` HTTP(S) allowlist used by Confluence evidence

  Rule: The administrator can answer the active question

    Scenario: The administrator answers a question
      Given the answer is non-empty after trimming
      When the administrator presses `Send answer`
      Then the client sends `questionId`, answer and idempotency key to `/answer`
      And a successful detail response replaces the workspace
      And the answer textarea is cleared

    Scenario: An answer error preserves the text for retry
      Given the answer textarea contains a non-empty answer
      When the answer request returns an API error
      Then the conversation panel shows the API message
      And it keeps the entered answer and leaves the Send answer action available for retry

    Scenario: An empty answer is submitted
      Given the answer textarea is blank
      When the administrator presses `Send answer`
      Then it shows `Write an answer before sending it to the agent.`
      And it does not send an answer request

  Rule: The proposal is temporary and only allowed Jira fields are diffed

    Scenario: No proposal is available
      Given `proposal` is null
      When the proposal panel renders
      Then it shows `Waiting for the runner`

    Scenario: A proposal is available
      Given the proposal contains a non-empty Jira patch and base revision
      When the proposal panel renders
      Then it shows proposal ID, rationale, base revision, evidence and Current/Proposed diff cells
      And the diff includes only summary, description, labels and custom fields present in the patch

    Scenario: A no-op value is present in a non-empty patch
      Given a proposed field has the same formatted value as the current issue
      When the diff is built
      Then the field is represented as unchanged
      And no additional Jira field is introduced

  Rule: Approval uses optimistic concurrency and an asynchronous Jira publication

    Scenario: A draft is ready for approval
      Given the workspace status is `draft_ready` and a proposal exists
      When the administrator presses `Approve and publish`
      Then the client sends proposal ID, expected base revision and idempotency key to `/approve`
      And an accepted result changes the visible status to `Publishing to Jira`

    Scenario: Jira drifts before approval
      Given the approval result is `{ outcome: conflict, status: draft_ready }`
      When the client receives it
      Then the workspace is refreshed
      And the proposal panel says `Jira changed before approval`
      And the administrator must review the refreshed diff before another approval

    Scenario: An approval error does not silently publish
      Given a draft-ready proposal is visible
      When the approval request returns an API error
      Then the proposal panel shows the API message
      And it keeps the proposal and diff visible without changing the workspace to publishing

    Scenario: Approval is attempted before draft state
      Given the workspace status is queued, agent_working, publishing, completed or failed
      When the proposal panel renders
      Then the approval button is disabled
      And its label is `Waiting for draft state`

  Rule: In-progress and terminal statuses are observable

    Scenario: The agent or outbox is still progressing
      Given the workspace status is queued, agent_working or publishing
      When five seconds elapse
      Then the web hook refreshes the workspace

    Scenario: Jira publication completes
      Given the workspace status is `completed`
      When the workspace renders
      Then it says `Published to Jira`
      And it describes the ticket as the source of truth

    Scenario: The collaborative edit fails
      Given the workspace status is `failed`
      And a failure message is present
      When the workspace renders
      Then it shows the failure message
      And it states that Jira was not silently overwritten
