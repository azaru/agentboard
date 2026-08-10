import type { CollaborativeEditSessionDetail } from '@agentboard/contracts';
import { ErrorState, InlineNotice, LoadingState } from '../components/Feedback.js';
import { RevisionLine } from '../components/RevisionLine.js';
import { StatusBadge } from '../components/StatusBadge.js';
import type { WebApiClient } from '../api/client.js';
import { useWorkspace } from '../hooks/useWorkspace.js';
import { navigate } from '../hooks/useRoute.js';
import { sessionsRoute } from '../view-models/router.js';
import { openQuestion } from '../view-models/workspace.js';
import { statusViewModel } from '../view-models/status.js';
import { ConversationPanel } from './workspace/ConversationPanel.js';
import { CurrentIssuePanel } from './workspace/CurrentIssuePanel.js';
import { ProposalPanel } from './workspace/ProposalPanel.js';

export function WorkspaceScreen({ client, projectId, sessionId }: { client: WebApiClient; projectId: string; sessionId: string }) {
  const resource = useWorkspace(client, projectId, sessionId);
  if (resource.loading && !resource.workspace) return <LoadingState label="Loading collaborative workspace…" />;
  if (resource.error && !resource.workspace) {
    return <ErrorState message={resource.error.message} onRetry={() => void resource.refresh()} />;
  }
  if (!resource.workspace) {
    return <ErrorState message="This workspace is unavailable." onRetry={() => void resource.refresh()} />;
  }

  const workspace = resource.workspace;
  const status = statusViewModel(workspace.status);
  const question = openQuestion(workspace);

  return (
    <div className="content-column content-column--wide workspace-page">
      <WorkspaceHeading projectId={projectId} workspace={workspace} status={status} refreshing={resource.refreshing} onRefresh={resource.refresh} />
      <WorkspaceNotices workspace={workspace} error={resource.error?.message ?? null} conflict={resource.conflict} />
      <div className="workspace-grid">
        <div className="workspace-main">
          <CurrentIssuePanel workspace={workspace} />
          <ConversationPanel workspace={workspace} question={question} busy={resource.mutating} onAnswer={resource.answer} />
        </div>
        <aside className="workspace-side">
          <ProposalPanel workspace={workspace} busy={resource.mutating} onApprove={resource.approve} />
        </aside>
      </div>
    </div>
  );
}

function WorkspaceHeading({ projectId, workspace, status, refreshing, onRefresh }: {
  projectId: string;
  workspace: CollaborativeEditSessionDetail;
  status: ReturnType<typeof statusViewModel>;
  refreshing: boolean;
  onRefresh(): Promise<void>;
}) {
  return (
    <div className="workspace-heading">
      <button className="back-link" type="button" onClick={() => navigate(sessionsRoute(projectId))}>← Collaborative edits</button>
      <div className="workspace-heading__line">
        <div>
          <div className="eyebrow">{workspace.stage === 'business_refinement' ? 'Business refinement' : 'Technical resolution'}</div>
          <h1>{workspace.jiraIssue.issueKey}<span className="heading-muted"> · collaborative workspace</span></h1>
          <RevisionLine identity={workspace.jiraIssue} revision={workspace.jiraRevision} />
        </div>
        <div className="workspace-heading__status">
          <StatusBadge status={status} />
          {refreshing ? <span className="refresh-label">Refreshing…</span> : null}
          <button className="button button--secondary button--small" type="button" onClick={() => void onRefresh()}>Refresh</button>
        </div>
      </div>
    </div>
  );
}

function WorkspaceNotices({ workspace, error, conflict }: {
  workspace: CollaborativeEditSessionDetail;
  error: string | null;
  conflict: boolean;
}) {
  return <>
    <WorkspaceErrorNotice error={error} conflict={conflict} />
    {workspace.status === 'publishing' ? <InlineNotice tone="info">Your approval is queued for Jira. This workspace will refresh until the outbox confirms the new revision.</InlineNotice> : null}
    {workspace.status === 'completed' ? <InlineNotice tone="success">Published to Jira. The ticket is now the source of truth; this workspace keeps the conversation for continuity.</InlineNotice> : null}
    {workspace.status === 'failed' ? <InlineNotice tone="error">{workspace.failure ?? 'The collaborative edit failed. The Jira ticket was not silently overwritten.'}</InlineNotice> : null}
  </>;
}

function WorkspaceErrorNotice({ error, conflict }: { error: string | null; conflict: boolean }) {
  if (!error) return null;
  if (conflict) {
    return <InlineNotice tone="warning">The ticket changed while this workspace was open. Review the refreshed Jira state before approving.</InlineNotice>;
  }
  return <InlineNotice tone="error">{error}</InlineNotice>;
}
