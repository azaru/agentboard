import { describe, expect, it } from 'vitest';
import { evaluateSemanticMemoryRecall, type SemanticMemoryEvaluationCase } from './index.js';

describe('semantic memory evaluation', () => {
  it('computes repeatable recall@k for lexical and semantic search candidates', async () => {
    const cases: SemanticMemoryEvaluationCase[] = [
      { id: 'auth', query: 'login redirect failure', expectedIds: ['doc-auth'] },
      { id: 'billing', query: 'invoice webhook retry', expectedIds: ['doc-billing'] },
    ];

    const lexical = await evaluateSemanticMemoryRecall({
      cases,
      k: 1,
      search: async (query) => query.includes('invoice') ? [{ id: 'doc-billing' }] : [{ id: 'doc-runbook' }],
    });
    const semantic = await evaluateSemanticMemoryRecall({
      cases,
      k: 1,
      search: async (query) => query.includes('login') ? [{ id: 'doc-auth' }] : [{ id: 'doc-billing' }],
    });

    expect(lexical).toMatchObject({ hits: 1, possibleHits: 2, recallAtK: 0.5 });
    expect(semantic).toMatchObject({ hits: 2, possibleHits: 2, recallAtK: 1 });
    expect(semantic.recallAtK - lexical.recallAtK).toBeGreaterThanOrEqual(0.5);
  });
});
