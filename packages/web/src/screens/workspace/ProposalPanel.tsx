import { useEffect, useState } from 'react';
import type {
  ApproveCollaborativeEditInput,
  CollaborativeEditApprovalResult,
  CollaborativeEditSessionDetail,
} from '@agentboard/contracts';
import { InlineNotice } from '../../components/Feedback.js';
import { Panel } from '../../components/Panel.js';
import type { WebApiClient } from '../../api/client.js';
import { toUserFacingError } from '../../api/client.js';
import { createIdempotencyKey } from '../../view-models/idempotency.js';
import { buildJiraDiff, type JiraDiffRow } from '../../view-models/diff.js';
import { EvidenceList } from './Evidence.js';

interface ProposalPanelProps {
  workspace: CollaborativeEditSessionDetail;
  busy: boolean;
  onApprove(input: ApproveCollaborativeEditInput): Promise<CollaborativeEditApprovalResult | null>;
}

export function ProposalPanel({ workspace, busy, onApprove }: ProposalPanelProps) {
  const proposal = workspace.proposal;
  const [approvalError, setApprovalError] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => createIdempotencyKey(`approve-${proposal?.proposalId ?? 'proposal'}`));

  useEffect(() => {
    if (proposal) setIdempotencyKey(createIdempotencyKey(`approve-${proposal.proposalId}`));
  }, [proposal?.proposalId]);

  if (!proposal) {
    return (
      <Panel title="Proposal" eyebrow="Waiting for the runner">
        <div className="muted-block">When the agent has enough context it will propose a small, reviewable Jira patch here.</div>
      </Panel>
    );
  }

  const activeProposal = proposal;
  const diff = buildJiraDiff(workspace.currentIssue, activeProposal);

  async function approve() {
    setApprovalError(null);
    try {
      const result = await onApprove({
        proposalId: activeProposal.proposalId,
        expectedRevision: activeProposal.baseRevision,
        idempotencyKey,
      });
      if (isApprovalConflict(result)) {
        setApprovalError('Jira changed before approval. The workspace has been refreshed; review the new diff.');
        setIdempotencyKey(createIdempotencyKey(`approve-${activeProposal.proposalId}`));
      }
    } catch (reason: unknown) {
      setApprovalError(toUserFacingError(reason).message);
    }
  }

  return (
    <Panel title="Proposed Jira patch" eyebrow="Review before publishing" className="panel--proposal">
      <div className="proposal-meta">
        <span>Proposal <code>{activeProposal.proposalId}</code></span>
        <span>Based on revision <code>{activeProposal.baseRevision.revision}</code></span>
      </div>
      {activeProposal.rationale ? <p className="proposal-rationale">{activeProposal.rationale}</p> : null}
      <ProposalDiff rows={diff} />
      {activeProposal.evidence.length ? <EvidenceList evidence={activeProposal.evidence} /> : null}
      {approvalError ? <InlineNotice tone="warning">{approvalError}</InlineNotice> : null}
      <div className="approval-box">
        <div>
          <strong>Publish this patch to Jira?</strong>
          <span>Approval checks that Jira is still at revision {activeProposal.baseRevision.revision}.</span>
        </div>
        <button
          className="button button--primary button--full"
          type="button"
          onClick={() => void approve()}
          disabled={busy || workspace.status !== 'draft_ready'}
        >
          {approveLabel(workspace.status, busy)}
        </button>
      </div>
    </Panel>
  );
}

function ProposalDiff({ rows }: { rows: JiraDiffRow[] }) {
  return (
    <div className="diff-table" role="table" aria-label="Jira proposal diff">
      {rows.map((row) => <DiffRow key={row.field} row={row} />)}
    </div>
  );
}

function DiffRow({ row }: { row: JiraDiffRow }) {
  return (
    <div className="diff-row" role="row">
      <div className="diff-row__label">{row.label}</div>
      <DiffCell className="diff-cell--before" caption="Current" value={row.before} />
      <DiffCell className="diff-cell--after" caption="Proposed" value={row.after} />
    </div>
  );
}

function DiffCell({ className, caption, value }: { className: string; caption: string; value: string }) {
  return (
    <div className={`diff-cell ${className}`}>
      <span className="diff-cell__caption">{caption}</span>
      <pre>{value}</pre>
    </div>
  );
}

function isApprovalConflict(result: CollaborativeEditApprovalResult | null): boolean {
  return result?.outcome === 'conflict';
}

function approveLabel(status: CollaborativeEditSessionDetail['status'], busy: boolean): string {
  if (busy) return 'Publishing…';
  return status === 'draft_ready' ? 'Approve and publish' : 'Waiting for draft state';
}
