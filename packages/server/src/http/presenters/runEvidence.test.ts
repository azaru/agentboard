import { describe, expect, it } from 'vitest';
import type { RunContextEvidenceSnapshot } from '@agentboard/core';
import {
  toRunEvidenceSnapshotDto,
  toRunEvidenceSummaryDto,
} from './runEvidence.js';

describe('run evidence presenters', () => {
  it('converts core snapshots to canonical contract DTOs', () => {
    const snapshot = runEvidenceSnapshot();

    expect(toRunEvidenceSummaryDto(snapshot)).toEqual({
      id: 'snapshot-1',
      projectId: 'project-1',
      runId: 'run-1',
      taskId: 'task-1',
      sourceKeys: ['project.docs'],
      evidenceCount: 1,
      documentationCount: 1,
      metadata: { contextSelection: { budgetTokens: 1024 } },
      renderedContextHash: 'abc123',
      renderedContextBytes: 23,
      renderedContextTokensEstimate: 6,
      renderedContextRecordedAt: '2026-06-29T10:00:00.000Z',
      createdAt: '2026-06-29T09:59:00.000Z',
    });

    expect(toRunEvidenceSnapshotDto(snapshot)).toMatchObject({
      renderedContextRecordedAt: '2026-06-29T10:00:00.000Z',
      createdAt: '2026-06-29T09:59:00.000Z',
      evidence: [{
        sourceKey: 'project.docs',
        provider: 'agentboard-context',
        kind: 'documentation',
        title: 'Context doc',
        content: 'Evidence content',
        score: 0.9,
        rawScore: 1.4,
        normalizedScore: 0.9,
        scoreReasons: ['raw_score_clamped_0_1'],
      }],
      deliveredContextFiles: [{
        path: '.agentboard/context.md',
        content: '# Context',
        hash: 'def456',
        bytes: 9,
        tokensEstimate: 3,
      }],
    });
  });

  it('rejects delivered context file responses without computed metrics', () => {
    const snapshot = {
      ...runEvidenceSnapshot(),
      deliveredContextFiles: [{
        path: '.agentboard/context.md',
        content: '# Context',
      }],
    } as unknown as RunContextEvidenceSnapshot;

    expect(() => toRunEvidenceSnapshotDto(snapshot)).toThrow();
  });
});

function runEvidenceSnapshot(): RunContextEvidenceSnapshot {
  return {
    id: 'snapshot-1',
    projectId: 'project-1',
    runId: 'run-1',
    taskId: 'task-1',
    sourceKeys: ['project.docs'],
    evidence: [{
      sourceKey: 'project.docs',
      provider: 'agentboard-context',
      kind: 'documentation',
      title: 'Context doc',
      content: 'Evidence content',
      score: 0.9,
      rawScore: 1.4,
      normalizedScore: 0.9,
      scoreReasons: ['raw_score_clamped_0_1'],
    }],
    documentation: [{
      id: 'doc-1',
      title: 'Context doc',
      url: 'https://docs.test/doc-1',
      spaceKey: 'ENG',
      score: 0.9,
      content: 'Evidence content',
    }],
    metadata: { contextSelection: { budgetTokens: 1024 } },
    renderedContext: '# Context\nExact payload',
    renderedContextHash: 'abc123',
    renderedContextBytes: 23,
    renderedContextTokensEstimate: 6,
    renderedContextRecordedAt: new Date('2026-06-29T10:00:00.000Z'),
    deliveredContextFiles: [{
      path: '.agentboard/context.md',
      content: '# Context',
      hash: 'def456',
      bytes: 9,
      tokensEstimate: 3,
    }],
    createdAt: new Date('2026-06-29T09:59:00.000Z'),
  };
}
