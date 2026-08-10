import type { CollaborativeEditSessionDetail } from '@agentboard/contracts';
import { Panel } from '../../components/Panel.js';
import { adfToText, formatJsonValue } from '../../view-models/jira.js';

export function CurrentIssuePanel({ workspace }: { workspace: CollaborativeEditSessionDetail }) {
  const fields = workspace.currentIssue?.fields;
  const content = fields ? <IssueFields fields={fields} /> : <MissingIssueSnapshot revision={workspace.jiraRevision.revision} />;

  return (
    <Panel title="Current Jira issue" eyebrow="Read-through view" action={<span className="panel-meta">Never stored as an approved artifact</span>}>
      {content}
    </Panel>
  );
}

function MissingIssueSnapshot({ revision }: { revision: string }) {
  return <div className="muted-block">The Jira snapshot is not available in this response. The agent revision is <code>{revision}</code>.</div>;
}

function IssueFields({ fields }: { fields: NonNullable<CollaborativeEditSessionDetail['currentIssue']>['fields'] }) {
  return (
    <div className="issue-fields">
      <div className="issue-field issue-field--summary">
        <span className="issue-field__label">Summary</span>
        <strong>{fields.summary}</strong>
      </div>
      <div className="issue-field">
        <span className="issue-field__label">Description</span>
        <p className="issue-description">{adfToText(fields.description) || 'No description'}</p>
      </div>
      <div className="issue-field">
        <span className="issue-field__label">Labels</span>
        <div className="tag-list">
          {fields.labels.length
            ? fields.labels.map((label) => <span className="tag" key={label}>{label}</span>)
            : <span className="muted">No labels</span>}
        </div>
      </div>
      <div className="issue-field">
        <span className="issue-field__label">Custom fields</span>
        <pre className="json-preview">{formatJsonValue(fields.customFields)}</pre>
      </div>
    </div>
  );
}
