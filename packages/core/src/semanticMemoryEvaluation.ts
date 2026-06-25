export interface SemanticMemoryEvaluationCase {
  id: string;
  query: string;
  expectedIds: string[];
}

export interface SemanticMemoryEvaluationResult {
  k: number;
  cases: number;
  hits: number;
  possibleHits: number;
  recallAtK: number;
}

export async function evaluateSemanticMemoryRecall(input: {
  cases: SemanticMemoryEvaluationCase[];
  k: number;
  search: (query: string, k: number) => Promise<Array<{ id: string }>>;
}): Promise<SemanticMemoryEvaluationResult> {
  const k = Math.max(1, Math.floor(input.k));
  let hits = 0;
  let possibleHits = 0;

  for (const evaluationCase of input.cases) {
    const expected = new Set(evaluationCase.expectedIds);
    if (expected.size === 0) continue;
    possibleHits += Math.min(expected.size, k);
    const results = await input.search(evaluationCase.query, k);
    for (const result of results.slice(0, k)) {
      if (expected.has(result.id)) hits += 1;
    }
  }

  return {
    k,
    cases: input.cases.length,
    hits,
    possibleHits,
    recallAtK: possibleHits === 0 ? 0 : hits / possibleHits,
  };
}
