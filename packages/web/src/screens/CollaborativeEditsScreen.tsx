import { useState } from 'react';
import type { CollaborativeEditStageKind, JiraIssueLocator } from '@agentboard/api-client';
import { EmptyState, ErrorState, InlineNotice, LoadingState } from '../components/Feedback.js';
import { Panel } from '../components/Panel.js';
import { RevisionLine } from '../components/RevisionLine.js';
import { StatusBadge } from '../components/StatusBadge.js';
import { Field, TextInput } from '../components/Field.js';
import { useProjectData } from '../hooks/useProjectData.js';
import { navigate } from '../hooks/useRoute.js';
import { toUserFacingError, type UserFacingError, type WebApiClient as Client } from '../api/client.js';
import { createIdempotencyKey } from '../view-models/idempotency.js';
import { workspaceRoute } from '../view-models/router.js';
import { statusViewModel } from '../view-models/status.js';

export function CollaborativeEditsScreen({ client, projectId }: { client: Client; projectId: string }) {
  const data = useProjectData(client, projectId);
  const [showStart, setShowStart] = useState(false);
  const [startError, setStartError] = useState<UserFacingError | null>(null);
  if (data.loading) return <LoadingState label="Loading collaborative edits…" />;
  if (data.error || !data.data) return <ErrorState message={data.error?.message ?? 'Project data is unavailable.'} onRetry={data.reload} />;
  const { project, sessions } = data.data;
  return (
    <div className="content-column content-column--wide">
      <div className="page-heading">
        <div>
          <div className="eyebrow">{project.slug}</div>
          <h1>Collaborative edits</h1>
          <p>Turn an ambiguous Jira issue into a shared, reviewable patch.</p>
        </div>
        <div className="page-heading__actions">
          <button className="button button--secondary" type="button" onClick={data.reload}>Refresh</button>
          <button className="button button--primary" type="button" onClick={() => { setStartError(null); setShowStart((visible) => !visible); }}>
            {showStart ? 'Close' : 'Start a session'}
          </button>
        </div>
      </div>
      {startError ? <InlineNotice tone="error">{startError.message}</InlineNotice> : null}
      {showStart ? <StartSessionForm client={client} projectId={projectId} onCreated={(sessionId) => navigate(workspaceRoute(projectId, sessionId))} onError={setStartError} /> : null}
      {sessions.length === 0 ? (
        <EmptyState title="No collaborative edits" message="Start one for a Jira issue, or use the stable workspace link from Jira when an agent has already opened a session." action={<button type="button" className="button button--secondary" onClick={() => setShowStart(true)}>Start a session</button>} />
      ) : (
        <Panel title="Active and recent sessions" eyebrow={`${sessions.length} session${sessions.length === 1 ? '' : 's'}`} action={<span className="panel-meta">Auto-refresh is conservative</span>}>
          <div className="session-list">
            {sessions.map((session) => {
              const status = statusViewModel(session.status);
              return (
                <button type="button" className="session-row" key={session.id} onClick={() => navigate(workspaceRoute(projectId, session.id))}>
                  <span className="session-row__main">
                    <span className="session-row__title">{session.jiraIssue.issueKey}</span>
                    <span className="session-row__subtitle">{session.stage === 'business_refinement' ? 'Business refinement' : 'Technical resolution'} · {formatDate(session.updatedAt)}</span>
                  </span>
                  <RevisionLine identity={session.jiraIssue} revision={session.jiraRevision} />
                  <StatusBadge status={status} />
                  <span className="session-row__arrow" aria-hidden="true">→</span>
                </button>
              );
            })}
          </div>
        </Panel>
      )}
    </div>
  );
}

function StartSessionForm({ client, projectId, onCreated, onError }: { client: Client; projectId: string; onCreated: (sessionId: string) => void; onError: (error: UserFacingError) => void }) {
  const [stage, setStage] = useState<CollaborativeEditStageKind>('business_refinement');
  const [siteUrl, setSiteUrl] = useState('');
  const [projectKey, setProjectKey] = useState('');
  const [issueKey, setIssueKey] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [idempotencyKey] = useState(() => createIdempotencyKey('create-session'));
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    try {
      const locator: JiraIssueLocator = { provider: 'jira', siteUrl: siteUrl.trim(), projectKey: projectKey.trim(), issueKey: issueKey.trim() };
      const session = await client.createCollaborativeEditSession(projectId, { stage, jiraIssue: locator, idempotencyKey });
      onCreated(session.id);
    } catch (reason: unknown) {
      onError(toUserFacingError(reason));
    } finally {
      setSubmitting(false);
    }
  }
  return (
    <Panel title="Start a collaborative edit" eyebrow="Create from Jira identity" className="panel--accent">
      <form className="form-grid" onSubmit={submit}>
        <Field label="Stage" required><select className="text-input" value={stage} onChange={(event) => setStage(event.target.value as CollaborativeEditStageKind)}><option value="business_refinement">Business refinement</option><option value="technical_resolution">Technical resolution</option></select></Field>
        <Field label="Jira site URL" hint="Example: https://acme.atlassian.net" required><TextInput type="url" value={siteUrl} onChange={(event) => setSiteUrl(event.target.value)} placeholder="https://acme.atlassian.net" required /></Field>
        <Field label="Project key" required><TextInput value={projectKey} onChange={(event) => setProjectKey(event.target.value)} placeholder="APP" required /></Field>
        <Field label="Issue key" required><TextInput value={issueKey} onChange={(event) => setIssueKey(event.target.value)} placeholder="APP-123" required /></Field>
        <div className="form-actions"><button className="button button--primary" type="submit" disabled={submitting}>{submitting ? 'Starting…' : 'Start session'}</button></div>
      </form>
    </Panel>
  );
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? value : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}
