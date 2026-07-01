import {
  RunEvidenceSnapshotSchema,
  RunEvidenceSummarySchema,
  type RunEvidenceSnapshot,
  type RunEvidenceSummary,
} from '@agentboard/contracts';
import type { RunContextEvidenceSnapshot } from '@agentboard/core';

function isoDate(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

export function toRunEvidenceSummaryDto(snapshot: RunContextEvidenceSnapshot): RunEvidenceSummary {
  return RunEvidenceSummarySchema.parse({
    id: snapshot.id,
    projectId: snapshot.projectId,
    runId: snapshot.runId,
    taskId: snapshot.taskId,
    sourceKeys: snapshot.sourceKeys,
    evidenceCount: snapshot.evidence.length,
    documentationCount: snapshot.documentation.length,
    metadata: snapshot.metadata,
    renderedContextHash: snapshot.renderedContextHash,
    renderedContextBytes: snapshot.renderedContextBytes,
    renderedContextTokensEstimate: snapshot.renderedContextTokensEstimate,
    renderedContextRecordedAt: isoDate(snapshot.renderedContextRecordedAt),
    createdAt: snapshot.createdAt.toISOString(),
  });
}

export function toRunEvidenceSnapshotDto(snapshot: RunContextEvidenceSnapshot): RunEvidenceSnapshot {
  return RunEvidenceSnapshotSchema.parse({
    id: snapshot.id,
    projectId: snapshot.projectId,
    runId: snapshot.runId,
    taskId: snapshot.taskId,
    sourceKeys: snapshot.sourceKeys,
    evidence: snapshot.evidence,
    documentation: snapshot.documentation,
    metadata: snapshot.metadata,
    renderedContext: snapshot.renderedContext,
    renderedContextHash: snapshot.renderedContextHash,
    renderedContextBytes: snapshot.renderedContextBytes,
    renderedContextTokensEstimate: snapshot.renderedContextTokensEstimate,
    renderedContextRecordedAt: isoDate(snapshot.renderedContextRecordedAt),
    deliveredContextFiles: snapshot.deliveredContextFiles,
    createdAt: snapshot.createdAt.toISOString(),
  });
}
