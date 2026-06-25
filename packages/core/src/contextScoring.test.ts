import { describe, expect, it } from 'vitest';
import { selectContextEvidence, type ContextEvidence } from './index.js';

describe('context evidence scoring', () => {
  it('normalizes scores and produces deterministic global ordering', () => {
    const selection = selectContextEvidence({
      evidence: [
        evidence({ id: 'low', title: 'Low', kind: 'task', score: 0.2 }),
        evidence({ id: 'missing', title: 'Decision', kind: 'decision', score: undefined }),
        evidence({ id: 'high', title: 'High', kind: 'documentation', score: 1.4 }),
      ],
    });

    expect(selection.evidence.map(item => item.id)).toEqual(['high', 'missing', 'low']);
    expect(selection.evidence.map(item => item.score)).toEqual([1, 0.8, 0.2]);
    expect(selection.evidence[0]).toMatchObject({
      rawScore: 1.4,
      normalizedScore: 1,
      scoreReasons: ['raw_score_clamped_0_1'],
    });
    expect(selection.evidence[1]?.metadata?.['contextScoring']).toMatchObject({
      rawScore: null,
      normalizedScore: 0.8,
      reasons: ['default_kind_score:decision'],
    });
  });

  it('deduplicates by stable source identity and keeps the most relevant item', () => {
    const selection = selectContextEvidence({
      evidence: [
        evidence({ id: 'doc-1', title: 'Old duplicate', kind: 'documentation', score: 0.2 }),
        evidence({ id: 'doc-1', title: 'Better duplicate', kind: 'documentation', score: 0.9 }),
        evidence({ id: 'task-1', title: 'Task', kind: 'task', score: 0.5 }),
      ],
    });

    expect(selection.evidence.map(item => item.title)).toEqual(['Better duplicate', 'Task']);
    expect(selection.discarded).toEqual([expect.objectContaining({
      reason: 'duplicate_identity',
      identity: 'documentation:doc-1',
      duplicateOf: 'documentation:doc-1',
      title: 'Old duplicate',
    })]);
  });

  it('deduplicates by normalized content hash across source identities', () => {
    const selection = selectContextEvidence({
      evidence: [
        evidence({ id: 'doc-a', title: 'A', content: 'Same   content', score: 0.3 }),
        evidence({ id: 'doc-b', title: 'B', content: 'same content', score: 0.7 }),
      ],
    });

    expect(selection.evidence).toHaveLength(1);
    expect(selection.evidence[0]?.id).toBe('doc-b');
    expect(selection.evidence[0]?.score).toBe(0.7);
    expect(selection.discarded[0]?.reason).toBe('duplicate_content');
  });

  it('applies per-profile token budget and reports budget discards', () => {
    const selection = selectContextEvidence({
      agentProfileSnapshot: {
        modelConfig: {
          contextBudgetTokens: 80,
          contextCharsPerToken: 4,
        },
      },
      evidence: [
        evidence({ id: 'keep', title: 'Keep', score: 0.9, content: 'x'.repeat(120) }),
        evidence({ id: 'drop', title: 'Drop', score: 0.1, content: 'x'.repeat(400) }),
      ],
    });

    expect(selection.budgetTokens).toBe(80);
    expect(selection.estimatedTokens).toBeLessThanOrEqual(80);
    expect(selection.evidence.map(item => item.id)).toEqual(['keep']);
    expect(selection.discarded).toEqual([expect.objectContaining({
      reason: 'budget_exceeded',
      identity: 'documentation:drop',
    })]);
  });
});

function evidence(overrides: Partial<ContextEvidence> = {}): ContextEvidence {
  return {
    sourceKey: 'project.docs',
    provider: 'agentboard-context',
    kind: 'documentation',
    id: 'doc',
    title: 'Doc',
    content: 'Useful context',
    score: 0.5,
    metadata: {},
    ...overrides,
  };
}
