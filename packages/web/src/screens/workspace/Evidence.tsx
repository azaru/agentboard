import type { EvidenceReference } from '@agentboard/contracts';
import { safeExternalUrl } from '../../view-models/jira.js';

export function EvidenceList({ evidence }: { evidence: EvidenceReference[] }) {
  return (
    <div className="evidence-list">
      <span className="issue-field__label">Evidence</span>
      {evidence.map((item, index) => (
        <EvidenceItem item={item} key={`${item.kind}-${index}`} />
      ))}
    </div>
  );
}

function EvidenceItem({ item }: { item: EvidenceReference }) {
  if (item.kind === 'repository') return <RepositoryEvidence item={item} />;
  if (item.kind === 'confluence') return <ConfluenceEvidence item={item} />;
  return <JiraEvidence item={item} />;
}

function RepositoryEvidence({ item }: { item: Extract<EvidenceReference, { kind: 'repository' }> }) {
  const line = formatLineRange(item.lineStart, item.lineEnd);
  return (
    <span className="evidence-item">
      <span className="evidence-item__kind">GH</span>
      {item.repository.fullName} · {item.path}{line}
    </span>
  );
}

function formatLineRange(lineStart: number | undefined, lineEnd: number | undefined): string {
  if (lineStart === undefined) return '';
  if (lineEnd === undefined || lineEnd === lineStart) return `:${lineStart}`;
  return `:${lineStart}–${lineEnd}`;
}

function ConfluenceEvidence({ item }: { item: Extract<EvidenceReference, { kind: 'confluence' }> }) {
  const url = safeExternalUrl(item.pageUrl);
  return (
    <span className="evidence-item">
      <span className="evidence-item__kind">CF</span>
      {url ? <a href={url} target="_blank" rel="noreferrer">Page {item.pageId} ↗</a> : `Page ${item.pageId}`}
    </span>
  );
}

function JiraEvidence({ item }: { item: Extract<EvidenceReference, { kind: 'jira' }> }) {
  return (
    <span className="evidence-item">
      <span className="evidence-item__kind">JR</span>
      {item.issueKey} · {item.field ?? 'issue'}
    </span>
  );
}
