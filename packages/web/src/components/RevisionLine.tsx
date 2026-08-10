import type { JiraIssueIdentity, JiraIssueRevision } from '@agentboard/contracts';

export function RevisionLine({ identity, revision }: { identity: JiraIssueIdentity; revision: JiraIssueRevision }) {
  const issueUrl = `${identity.siteUrl.replace(/\/$/, '')}/browse/${encodeURIComponent(identity.issueKey)}`;
  return (
    <div className="revision-line">
      <a href={issueUrl} target="_blank" rel="noreferrer">{identity.issueKey}<span aria-hidden="true"> ↗</span></a>
      <span className="revision-line__separator">·</span>
      <span>Jira revision <code>{revision.revision}</code></span>
      <span className="revision-line__hash" title={revision.hash}>#{revision.hash.slice(0, 10)}</span>
    </div>
  );
}
